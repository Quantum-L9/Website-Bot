// Writes one evidence record with the real store.
// Usage: node [--import <preload>] --import tsx writer.fixture.mjs <evidence root>
const { FileEvidenceStore } = await import("../../../src/pipeline/evidence/FileEvidenceStore.ts");
const { fixtureAssemblyManifest, fixtureContext } = await import(
  "../../helpers/siteFactoryFixture.ts"
);
const evidence = new FileEvidenceStore({
  rootDir: process.argv[2],
  clientId: "ci-test-client",
  buildId: "lock-build",
  mode: "local-proof",
});
await evidence.writeAssembly({
  ...fixtureAssemblyManifest(fixtureContext()),
  buildId: "lock-build",
});
