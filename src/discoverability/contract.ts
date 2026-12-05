// L9_META: layer=discoverability, role=check_contract, status=active, version=1.0.0
//
// The governing criteria for discoverability. The contract file is data owned
// by this repository and consumed by SEO-Bot; nothing here derives a criterion
// from the site being judged (L9-CORRECTNESS-001).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CHECK_CONTRACT_SCHEMA = "l9.discoverability-check-contract/v1";

export const DEFAULT_CHECK_CONTRACT_PATH = fileURLToPath(
  new URL("../../contracts/discoverability_check_contract.json", import.meta.url),
);

export type CheckScope = "site" | "page";
export type SourceMode = "directory" | "url";
/**
 * Where a check is judged: a built directory, a served URL, or `surveillance`,
 * stateful checks only SEO-Bot's recurring monitor can judge (contract 1.2.0).
 */
export type CheckMode = SourceMode | "surveillance";

export interface DiscoverabilityCheck {
  id: string;
  class: string;
  scope: CheckScope;
  modes: CheckMode[];
  requirement: string;
  rejects: string[];
}

export interface ContractCrawler {
  token: string;
  operator: string;
  kind: "search" | "ai";
}

export interface DiscoverabilityContract {
  schema: typeof CHECK_CONTRACT_SCHEMA;
  version: string;
  owner: string;
  crawlers: ContractCrawler[];
  jsonld: {
    required_types: string[];
    organization_types: string[];
    fact_properties: string[];
  };
  thresholds: { min_body_text_chars: number };
  protected_statuses: number[];
  /** Transport criteria (1.2.0): judged in URL mode only. */
  transport?: {
    redirect_statuses: number[];
    max_https_redirect_hops: number;
    certificate_expiry_warn_days?: number;
    certificate_expiry_critical_days?: number;
  };
  checks: DiscoverabilityCheck[];
}

export interface LoadedCheckContract {
  contract: DiscoverabilityContract;
  sha256: string;
  path: string;
}

function assertContract(value: unknown, path: string): asserts value is DiscoverabilityContract {
  const candidate = value as Partial<DiscoverabilityContract> | null;
  const problems: string[] = [];
  if (candidate?.schema !== CHECK_CONTRACT_SCHEMA) problems.push("schema");
  if (!Array.isArray(candidate?.crawlers) || candidate.crawlers.length === 0)
    problems.push("crawlers");
  if (!Array.isArray(candidate?.checks) || candidate.checks.length === 0) problems.push("checks");
  if (!Array.isArray(candidate?.protected_statuses)) problems.push("protected_statuses");
  if (typeof candidate?.thresholds?.min_body_text_chars !== "number") problems.push("thresholds");
  if (!Array.isArray(candidate?.jsonld?.required_types)) problems.push("jsonld");
  for (const check of candidate?.checks ?? []) {
    // A check names the modes that can prove it: both, URL mode alone for what
    // only a served site shows, or surveillance for stateful checks only the
    // recurring monitor judges (transport, 1.2.0). Never an empty set.
    const modes = Array.isArray(check.modes) ? check.modes : [];
    const known: ReadonlySet<string> = new Set(["directory", "url", "surveillance"]);
    if (modes.length === 0 || modes.some((mode) => !known.has(mode)))
      problems.push(`checks.${check.id}.modes`);
  }
  const transportChecks = (candidate?.checks ?? []).some((check) => check.class === "transport");
  const transport = candidate?.transport;
  if (
    transportChecks &&
    (!Array.isArray(transport?.redirect_statuses) ||
      transport.redirect_statuses.length === 0 ||
      typeof transport.max_https_redirect_hops !== "number")
  )
    problems.push("transport");
  if (problems.length)
    throw new Error(`discoverability check contract ${path} is invalid: ${problems.join(", ")}`);
}

export function loadCheckContract(path = DEFAULT_CHECK_CONTRACT_PATH): LoadedCheckContract {
  const raw = readFileSync(path);
  const parsed: unknown = JSON.parse(raw.toString("utf-8"));
  assertContract(parsed, path);
  return {
    contract: parsed,
    sha256: createHash("sha256").update(raw).digest("hex"),
    path,
  };
}

export function contractCheckIds(contract: DiscoverabilityContract): string[] {
  return contract.checks.map((check) => check.id);
}
