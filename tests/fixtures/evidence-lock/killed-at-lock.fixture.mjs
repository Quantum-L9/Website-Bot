// Preload for writer.fixture.mjs: kills the writer (SIGKILL) in the first file operation after which
// the index lock exists, the earliest moment a killed run can leave a lock behind.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

const lock = join(process.argv[2], ".evidence-index.lock");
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
