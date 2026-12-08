// L9_META: layer=test, role=c11_m5_recorded_compiler_replay, status=active, version=1.0.0
//
// Campaign 11 M5-WIT. Replays the RECORDED output of the pinned compiler through the real
// CompilerRealizationStage (L6 6c) at its ProcessRunner seam, so the parity witnesses read
// compiler-native output without a compiler checkout, a paid call or the network.
//
// Recorded fixture (read-only, committed by L3 from an actual compiler run at the pin):
// - request: semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml
// - result:  realized/sce-gdr-02/quantumaipartners_com.v1.compile-result.yaml
// - tree:    realized/sce-gdr-02/quantumaipartners_com.v1/
// The replay writes each requested output's recorded bytes and answers with the recorded result
// verbatim. The stage then checks the written tree against the compiler's own observations, so
// a recorded tree that drifted from its result fails the stage instead of passing silently.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import type { ProcessOutcome, ProcessRunner } from "../../../src/realization/semanticCompiler.js";
import { PIN, ROOT } from "../c11-enforcement/compiler.js";

export const RECORDED_REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
export const RECORDED_RESULT = "realized/sce-gdr-02/quantumaipartners_com.v1.compile-result.yaml";
export const RECORDED_TREE = "realized/sce-gdr-02/quantumaipartners_com.v1";

const answer = (stdout: string, exitCode = 0): ProcessOutcome => ({ exitCode, stdout, stderr: "" });

/** git, the import probe and `compile`, answered from the recorded compiler run. */
export class RecordedCompilerReplay implements ProcessRunner {
  compiles = 0;

  async run(command: string, args: string[]): Promise<ProcessOutcome> {
    if (command === "git") return answer(args.includes("status") ? "" : `${PIN.sha}\n`);
    // The stage runs <root>/.venv/bin/python, so the checkout root is three levels up.
    const checkout = dirname(dirname(dirname(command)));
    if (args[0] === "-c") return answer(`${join(checkout, "src", PIN.package)}\n`);
    return this.compile(args[3]);
  }

  private compile(requestFile: string): ProcessOutcome {
    this.compiles += 1;
    const request = parse(readFileSync(requestFile, "utf8")) as {
      output_root: string;
      outputs: { path: string }[];
    };
    for (const { path } of request.outputs) {
      const file = join(request.output_root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, readFileSync(join(ROOT, RECORDED_TREE, path)));
    }
    return answer(readFileSync(join(ROOT, RECORDED_RESULT), "utf8"));
  }
}
