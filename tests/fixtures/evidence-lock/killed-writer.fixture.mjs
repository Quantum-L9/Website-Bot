// Writes evidence with the real store and is killed (SIGKILL) in the first file operation after which
// the index lock exists: the earliest moment a killed run can leave a lock behind.
// Usage: node --import tsx killed-writer.fixture.mjs <evidence root>
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

const root = process.argv[2];
const lock = join(root, ".evidence-index.lock");
const { existsSync } = fs;
for (const name of ["openSync", "writeFileSync", "linkSync", "renameSync", "copyFileSync"]) {
  const real = fs[name];
  fs[name] = (...args) => {
    const result = real(...args);
    if (existsSync(lock)) process.kill(process.pid, "SIGKILL");
    return result;
  };
}
syncBuiltinESMExports();

const { FileEvidenceStore } = await import("../../../src/pipeline/evidence/FileEvidenceStore.ts");
const { fixtureAssemblyManifest, fixtureContext } = await import(
  "../../helpers/siteFactoryFixture.ts"
);
const evidence = new FileEvidenceStore({
  rootDir: root,
  clientId: "ci-test-client",
  buildId: "lock-build",
  mode: "local-proof",
});
await evidence.writeAssembly({
  ...fixtureAssemblyManifest(fixtureContext()),
  buildId: "lock-build",
});
