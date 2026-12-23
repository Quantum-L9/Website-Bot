// L9_META: layer=test, role=c11_install_compiler, status=active, version=1.0.0
//
// What the compiler installer does to a root that already holds something, with a token. It used to
// remove whatever was there: a folder of someone's own files went, also through a link, and of two runs
// at once one could end with nothing but an environment and still report success. Everything here
// happens in a throwaway directory: its own repository, its own git remote in place of GitHub, and an
// rm that refuses any path outside it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const ROOT = process.cwd();
const SCRIPT = "scripts/c11/install-semantic-compiler.sh";
const REPOSITORY = "Quantum-L9/l9-semantic-compiler-engine";
const ENGINE = "engine";

interface Lab {
  /** Where the compiler is installed, and everything a run leaves beside it. */
  cache: string;
  root: string;
  /** Commits a new version of the fake compiler and pins it. */
  release(name: string): string;
  run(env?: Record<string, string>): Promise<{ status: number | null; stderr: string }>;
}

async function inLab(check: (lab: Lab) => Promise<void>): Promise<void> {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), "wb-install-")));
  const [repo, cache, bin] = ["repo", "cache", "bin"].map((name) => join(outer, name)) as [
    string,
    string,
    string,
  ];
  const remote = join(outer, "remotes", `${REPOSITORY}.git`);
  const git = (at: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-C", at, "-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
      {
        encoding: "utf8",
      },
    ).trim();
  const which = (name: string) =>
    execFileSync("bash", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();
  const tool = (name: string, body: string) =>
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  try {
    for (const dir of [dirname(join(repo, SCRIPT)), join(repo, "config"), cache, bin, remote])
      mkdirSync(dir, { recursive: true });
    cpSync(join(ROOT, SCRIPT), join(repo, SCRIPT));
    git(repo, "init", "--quiet");
    git(remote, "init", "--quiet");
    writeFileSync(join(remote, ".gitignore"), ".venv/\n__pycache__/\n*.egg-info/\n.env\n");
    // The environment is made slowly, so two runs meet in the middle of it.
    tool(
      "python3",
      `if [[ "$1 $2" == "-m venv" ]]; then sleep 0.3; mkdir -p "$3/bin"
  printf '#!/bin/sh\\n[ -z "$PIP_FAILS" ] || exit 1\\nsleep 0.3\\ntouch "%s/installed"\\n' "$3" > "$3/bin/pip"; chmod +x "$3/bin/pip"; exit 0; fi
exec "${which("python3")}" "$@"`,
    );
    tool(
      "npx",
      `root="\${@: -1}"
[[ "$(git -C "$root" rev-parse HEAD)" == "$(cat "${outer}/pin")" && -f "$root/.venv/installed" && -f "$root/version" ]] || exit 2`,
    );
    tool(
      "rm",
      `for path in "$@"; do case "$path" in -*|"${outer}"/?*) ;; *) echo "refused: rm $path" >&2; exit 1 ;; esac; done; exec "${which("rm")}" "$@"`,
    );
    await check({
      cache,
      root: join(cache, ENGINE),
      release(name) {
        writeFileSync(join(remote, "version"), name);
        git(remote, "add", ".gitignore", "version");
        git(remote, "commit", "--quiet", "-m", name);
        const sha = git(remote, "rev-parse", "HEAD");
        writeFileSync(
          join(repo, "config/semantic-compiler.json"),
          JSON.stringify({ repository: REPOSITORY, sha }),
        );
        writeFileSync(join(outer, "pin"), sha);
        return sha;
      },
      run: (env = {}) =>
        new Promise((done) => {
          const child = spawn("bash", [SCRIPT], {
            cwd: repo,
            env: {
              ...process.env,
              PATH: `${bin}:${process.env.PATH}`,
              L9_SEMANTIC_COMPILER_ROOT: join(cache, ENGINE),
              L9_SEMANTIC_COMPILER_TOKEN: "not-a-token",
              GIT_ALLOW_PROTOCOL: "file",
              GIT_CONFIG_COUNT: "1",
              GIT_CONFIG_KEY_0: `url.file://${join(outer, "remotes")}/.insteadOf`,
              GIT_CONFIG_VALUE_0: "https://github.com/",
              ...env,
            },
            stdio: ["ignore", "ignore", "pipe"],
          });
          let stderr = "";
          child.stderr.on("data", (text) => {
            stderr += text;
          });
          child.on("close", (status) => done({ status, stderr }));
        }),
    });
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}

const version = (root: string) => readFileSync(join(root, "version"), "utf8");
/** The installed compiler, whole, and nothing beside it. */
function assertInstalled(lab: Lab, name: string, at: string): void {
  assert.deepEqual(readdirSync(lab.cache), [ENGINE], at);
  assert.deepEqual(readdirSync(lab.root).sort(), [".git", ".gitignore", ".venv", "version"], at);
  assert.equal(version(lab.root), name, at);
  assert.ok(existsSync(join(lab.root, ".venv/installed")), at);
}

test("with a token, a root with someone's own files is refused and left whole, a linked one too", async () => {
  for (const linked of [false, true])
    await inLab(async (lab) => {
      lab.release("one");
      const real = linked ? join(lab.cache, "mine") : lab.root;
      mkdirSync(real);
      writeFileSync(join(real, "work.txt"), "uncommitted");
      if (linked) symlinkSync(real, lab.root);
      const before = readdirSync(lab.cache).sort();
      const result = await lab.run();
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /holds no compiler checkout; it is left as it is/);
      assert.deepEqual(readdirSync(lab.cache).sort(), before);
      assert.deepEqual(readdirSync(real), ["work.txt"]);
    });
});

test("with a token, the script's own checkout is replaced at a new pin and used as it is at the same", async () => {
  await inLab(async (lab) => {
    lab.release("one");
    const first = await lab.run();
    assert.equal(first.status, 0, first.stderr);
    assertInstalled(lab, "one", "a first install");
    // What using the compiler leaves in the checkout does not make it anyone's work.
    mkdirSync(join(lab.root, "__pycache__"));
    writeFileSync(join(lab.root, "__pycache__/a.pyc"), "");
    assert.equal((await lab.run()).status, 0);
    assert.ok(existsSync(join(lab.root, "__pycache__")), "a checkout at the pin is not replaced");
    lab.release("two");
    const second = await lab.run();
    assert.equal(second.status, 0, second.stderr);
    assertInstalled(lab, "two", "the new pin");
  });
});

test("with a token, a checkout someone worked in, or another repository, is never replaced", async () => {
  const git = (root: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
      { stdio: "pipe" },
    );
  const changes: Record<string, (root: string) => void> = {
    "an edited file": (root) => writeFileSync(join(root, "version"), "mine"),
    "a new file": (root) => writeFileSync(join(root, "notes.txt"), "mine"),
    "an ignored file": (root) => writeFileSync(join(root, ".env"), "mine"),
    "a branch": (root) => git(root, "branch", "mine"),
    "a commit": (root) => git(root, "commit", "--quiet", "--allow-empty", "-m", "mine"),
    "another repository": (root) =>
      writeFileSync(
        join(root, ".git/FETCH_HEAD"),
        readFileSync(join(root, ".git/FETCH_HEAD"), "utf8").replace(REPOSITORY, "someone/else"),
      ),
  };
  await inLab(async (lab) => {
    lab.release("one");
    const kept = join(lab.cache, "kept");
    assert.equal((await lab.run()).status, 0);
    cpSync(lab.root, kept, { recursive: true });
    lab.release("two");
    for (const [name, change] of Object.entries(changes)) {
      rmSync(lab.root, { recursive: true });
      cpSync(kept, lab.root, { recursive: true });
      change(lab.root);
      const files = readdirSync(lab.root).sort();
      const result = await lab.run();
      assert.equal(result.status, 2, `${name}: ${result.stderr}`);
      assert.match(result.stderr, /it is left as it is/, name);
      assert.deepEqual(readdirSync(lab.cache).sort(), [ENGINE, "kept"], name);
      assert.deepEqual(readdirSync(lab.root).sort(), files, name);
    }
  });
});

test("a run that fails after the swap puts the old checkout back", async () => {
  await inLab(async (lab) => {
    lab.release("one");
    assert.equal((await lab.run()).status, 0);
    lab.release("two");
    const failed = await lab.run({ PIP_FAILS: "1" });
    assert.equal(failed.status, 2, failed.stderr);
    assert.match(failed.stderr, /cannot install the compiler package/);
    assertInstalled(lab, "one", "the old checkout");
  });
});

test("two installs at once both end with the whole compiler, on an old checkout and on none", async () => {
  await inLab(async (lab) => {
    for (const name of ["one", "two", "three", "four"]) {
      lab.release(name);
      const runs = await Promise.all([lab.run(), lab.run()]);
      for (const { status, stderr } of runs) assert.equal(status, 0, `${name}: ${stderr}`);
      assertInstalled(lab, name, name);
    }
  });
});
