// Preload for writer.fixture.mjs: the writer's own lock file is removed just before its first link, as
// by another start that found it old because this writer was paused.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const { linkSync, rmSync } = fs;
let first = true;
fs.linkSync = (from, to) => {
  if (first) rmSync(from);
  first = false;
  return linkSync(from, to);
};
syncBuiltinESMExports();
