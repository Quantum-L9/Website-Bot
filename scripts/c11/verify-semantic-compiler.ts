// L9_META: layer=script, role=verify_semantic_compiler, status=active, version=1.0.0
//
// D-20 Q-2: verifies a compiler checkout against config/semantic-compiler.json with the same
// check CompilerRealizationStage runs before every compile: the checkout sha, a clean package
// path, and the installed package's digest. Prints the verified identity; any mismatch is the
// stage's typed COMPILER_REALIZATION_FAILED, exit 2.
//   npx tsx scripts/c11/verify-semantic-compiler.ts <compiler-root>
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  ExecFileProcessRunner,
  readCompilerPin,
  verifyCompilerInstallation,
} from "../../src/realization/semanticCompiler.js";

const root = process.argv[2];
try {
  const pin = readCompilerPin(process.cwd());
  const installed = await verifyCompilerInstallation(pin, root, new ExecFileProcessRunner());
  console.log(
    JSON.stringify({
      status: "VERIFIED",
      repository: installed.repository,
      sha: installed.sha,
      version: installed.version,
      executable_digest: installed.executableDigest,
    }),
  );
} catch (error) {
  const code = error instanceof BuildError ? error.code : "COMPILER_REALIZATION_FAILED";
  console.error(`${code}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
