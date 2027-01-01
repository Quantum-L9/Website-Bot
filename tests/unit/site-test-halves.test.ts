import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const RUNNER = resolve(import.meta.dirname, "../../scripts/run-site-factory-tests.mjs");

void test("a file stays in its half when another test file is added", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "half-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "tests/unit"), { recursive: true });
  const add = (name: string) => writeFileSync(join(cwd, "tests/unit", `${name}.test.ts`), "");
  const half = (value: string) =>
    execFileSync(process.execPath, [RUNNER, "--scope=local", "--list"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, SITE_TEST_HALF: value },
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .split("\n");
  const old = Array.from({ length: 20 }, (_, i) => `m${String(i).padStart(2, "0")}`);
  old.forEach(add);
  const first = half("1"); // ci.yml, 05:23
  add("a-new"); // merged before 06:07
  const second = half("2"); // build-and-validate.yml, 06:07
  const ran = [...first, ...second];
  for (const name of old)
    assert.equal(ran.filter((f) => f.endsWith(`/${name}.test.ts`)).length, 1, `${name} runs once`);
});
