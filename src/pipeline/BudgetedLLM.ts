// L9_META: layer=pipeline, role=llm_spend_admission, status=active, version=1.0.0
//
// Wraps the build's LLM adapter so every dispatch is admitted by the build's
// SpendLedger before it is sent, and every provider-reported cost is charged
// to the ledger as soon as the call returns. A call whose bill never came is charged at
// what was reserved for it. The adapter's own process-local
// allowance stays in place as the in-call backstop.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { UsageRecord, WebsiteFactoryLLM } from "../services/llm.js";
import { BuildError } from "./BuildError.js";
import type { SpendLedger } from "./SpendLedger.js";

/** Marks a wrapped adapter with its ledger and the adapter it wraps. */
const BUDGETED = Symbol.for("website-bot.budgeted-llm");

interface BudgetedMarker {
  ledger: SpendLedger;
  inner: WebsiteFactoryLLM;
}

function marker(llm: WebsiteFactoryLLM): BudgetedMarker | undefined {
  return (llm as unknown as Record<symbol, BudgetedMarker | undefined>)[BUDGETED];
}

export function isBudgetedLLM(llm: WebsiteFactoryLLM): boolean {
  return marker(llm) !== undefined;
}

export function budgetedLLM(adapter: WebsiteFactoryLLM, ledger: SpendLedger): WebsiteFactoryLLM {
  const existing = marker(adapter);
  if (existing?.ledger === ledger) return adapter;
  // Re-binding to a new ledger (a resumed run in the same process) unwraps first.
  const inner = existing?.inner ?? adapter;
  const drained: UsageRecord[] = [];

  const settle = (): void => {
    const records = typeof inner.flushUsage === "function" ? inner.flushUsage() : [];
    for (const record of records) {
      drained.push(record);
      if (record.costUsd > 0)
        ledger.charge("llm", record.costUsd, "provider_reported", record.stage);
      // What was reserved is spent as far as anyone can tell, so it counts against the cap.
      else if (record.unreportedUsd)
        ledger.charge("llm", record.unreportedUsd, "upper_bound", record.stage);
    }
  };

  const guarded =
    <A extends unknown[]>(call: (...args: A) => Promise<string>) =>
    async (...args: A): Promise<string> => {
      ledger.admit("llm", ledger.reserve.llm);
      try {
        return await call(...args);
      } catch (error) {
        // The adapter's own allowance is sized to the build's remaining cap;
        // its refusal happens before dispatch and is the same budget event.
        if (
          !(error instanceof BuildError) &&
          error instanceof Error &&
          error.message.startsWith("Budget exhausted for ") &&
          error.message.includes("of LLM_BUILD_BUDGET_USD")
        ) {
          settle();
          ledger.admit("llm", ledger.remainingUsd + ledger.reserve.llm);
        }
        throw error;
      } finally {
        settle();
      }
    };

  const wrapped: WebsiteFactoryLLM = {
    generateContent: guarded((prompt: string, context?: string) =>
      inner.generateContent(prompt, context),
    ),
    designReasoning: guarded((prompt: string) => inner.designReasoning(prompt)),
    generateSchema: guarded((prompt: string) => inner.generateSchema(prompt)),
    validateLayout: guarded((imagePaths: string[], context: string) =>
      inner.validateLayout(imagePaths, context),
    ),
    strategize: guarded((...args: Parameters<WebsiteFactoryLLM["strategize"]>) =>
      inner.strategize(...args),
    ),
    recordUsage(stage, taskType, inputTokens, outputTokens, costUsd, model) {
      inner.recordUsage(stage, taskType, inputTokens, outputTokens, costUsd, model);
      settle();
    },
    flushUsage() {
      settle();
      return drained.splice(0, drained.length);
    },
  };
  Object.defineProperty(wrapped, BUDGETED, { value: { ledger, inner } satisfies BudgetedMarker });
  return wrapped;
}

/**
 * `env` with the adapter's own allowance held to what the ledger has left, so its in-call
 * reservation can never authorize spend the ledger lacks.
 */
export function envWithinLedger(
  ledger: Pick<SpendLedger, "remainingUsd">,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const configured = Number(env.LLM_BUILD_BUDGET_USD);
  const remaining = Math.max(ledger.remainingUsd, 0.000001);
  return {
    ...env,
    LLM_BUILD_BUDGET_USD: String(
      Number.isFinite(configured) && configured > 0 ? Math.min(configured, remaining) : remaining,
    ),
  };
}

/**
 * A budgeted client for a run that also buys other things. An adapter counts only its own calls
 * against the allowance it was made with, so pictures bought in between would not reduce it. Here
 * each call gets an adapter whose allowance is what the ledger has left at that moment. Calls must
 * be made one at a time.
 *
 * `inFlight` names a file that holds what a call may cost while it runs. A process killed in the
 * middle leaves it behind, and the next one charges it: the provider may have billed the call.
 */
export function ledgerBoundLLM(
  ledger: SpendLedger,
  create: (env: NodeJS.ProcessEnv, onDispatch: (reservedUsd: number) => void) => WebsiteFactoryLLM,
  env: NodeJS.ProcessEnv = process.env,
  inFlight?: string,
): Pick<WebsiteFactoryLLM, "strategize"> {
  if (inFlight && existsSync(inFlight)) {
    const left = JSON.parse(readFileSync(inFlight, "utf8")) as { reserved_usd: number };
    ledger.charge("llm", left.reserved_usd, "upper_bound", "interrupted-call");
    rmSync(inFlight);
  }
  const onDispatch = (reservedUsd: number): void => {
    if (inFlight) writeFileSync(inFlight, JSON.stringify({ reserved_usd: reservedUsd }), "utf8");
  };
  return {
    async strategize(...args) {
      try {
        const llm = create(envWithinLedger(ledger, env), onDispatch);
        return await budgetedLLM(llm, ledger).strategize(...args);
      } finally {
        if (inFlight) rmSync(inFlight, { force: true });
      }
    },
  };
}
