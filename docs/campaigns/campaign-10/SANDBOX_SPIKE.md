# Sandbox spike: building generated presentation code under low privilege

**Outcome: FEASIBLE on this host, with one host-side finding.** Generated Astro, CSS, SVG and vanilla JS builds inside a container with no network, a read-only rootfs, uid 65534, no capabilities, no-new-privileges and pids/memory/CPU/time limits. Pinned dependencies are baked into a root-owned image by a separate trusted step. Builds take about 1.6–1.9 s wall each, and dist is byte-identical across 5 runs. Every hostile control was blocked by the static pre-validator, contained by the sandbox, or caught by the post-build dist validator. **No control FAILED.** Four controls passed the static validator, including an obfuscated `process` reach. The sandbox (or the dist validator) is therefore the real boundary, and the static validator is only a first filter.

**Host-side finding:** the sandbox cannot stop untrusted code from planting **symlinks in its own output** that point at host paths. After a naive copy-out, `cat dist/leak.txt` on the host printed the host's fake secret. The post-build validator blocks this. Any production copy-out must refuse symlinks and must not follow them.

Scope kept: offline only, no provider or model calls, no deploys. Nothing was installed on the host, and no repo was written or committed (`Website-Bot` at `0e4b0a1d` has 0 dirty entries). Everything is under `/tmp/claude-0/s/252369128677/scratchpad/sandbox/`.

## Artifacts

| What | Path |
|---|---|
| Trusted image recipe | `image/Dockerfile`, `image/package.json`, `image/shell/` (astro.config, BaseLayout, ContactAction, types, entrypoint) |
| Untrusted-step runner (exact flags) | `bin/run-sandbox.sh` |
| Static pre-validator | `validator/prevalidate.mjs` |
| Post-build dist validator | `validator/postvalidate.mjs` |
| Negative-control generator | `bin/make-controls.sh` (+ n3b/n3c/n5d made inline, see table) |
| Witness generated source | `cases/witness/gen/` (trusted inputs: `cases/trusted/`) |
| Lockfile generated in trusted step | `evidence/package-lock.json` |
| Validator verdicts | `evidence/prevalidate/*.json`, `evidence/postvalidate-*.json` |
| Screenshots (served from 127.0.0.1) | `evidence/shots/{desktop,mobile}_{,process_}.png` |
| Per-run logs / state / output listing | `runs/<case>/{container.log,result.json,out-listing.txt,docker-run.cmd}` |

## Digests

| Item | Value |
|---|---|
| Base image | `node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb` (node v22.23.5) |
| Built image | `wb-sandbox:spike` id `sha256:6c3d49a26b633da8e4d8f15260e02546df3cd9f13fc3088c50e8b983c7bc7f66`: 781 MB on disk, 182 MB content |
| Lockfile | `package-lock.json` sha256 `3c52422e23a1c8070b6f7fa1e89c28ce920c74d36ea826965ebe99763c10d141`. Computed in-image and re-checked on the extracted copy. It has 367 packages: astro 7.4.7, vite 8.4.1, sharp 0.35.6. The only package with an install script is `fsevents` (darwin-only). It was installed with `npm ci --ignore-scripts`. |
| Witness source digest | `d378d764…4ef5fef` (sha256 over sorted file hashes of `cases/witness/gen`) |
| Trusted inputs digest | `0f22e084…4e6dc6d` |
| Witness dist digest | `ef36eeb9e677faca7c970f6d61148cc29dd6bcbff1923e8bfb654e458b365458`, identical in 6/6 builds |

The image declares no proxy or CA environment and does not contain `/deps-ca.crt`: the proxy and CA exist only in the `deps` build stage. Its `docker history` contains 0 proxy references. `node_modules` is owned by root with mode `go-w`, and `touch` as uid 65534 returned `Permission denied`. `npx` and `corepack` were removed.

## Design

- **Trusted step** (network allowed): `docker build --network host --build-arg HTTPS_PROXY=…`. The multi-stage `deps` stage runs `npm install --package-lock-only` and then `npm ci --ignore-scripts`. The final stage starts again from the same pinned base and copies only `node_modules` and the lockfile, plus the trusted shell: `astro.config.mjs` (fixed `outDir`, caches in `/tmp`, sitemap integration, `@shell` alias), `BaseLayout.astro` (head, title, canonical, JSON-LD, nav, footer contact), `ContactAction.astro` (renders only `tel:`, `mailto:` and relative CTAs) and `types.ts` (`RouteProps`).
- **Trusted per-build inputs** (`/trusted`, read-only): `pages/*.astro` are emitted by the assembler, one per verified route. Each binds `content.json` into `<BaseLayout><GeneratedBody {...props}/></BaseLayout>`. `data/site.json` and `data/content.json` hold the facts, CTA and canonical base. The generated side never writes routes, head, metadata or CTA destinations.
- **Untrusted input** (`/gen`, read-only): `routes/<id>.astro`, `parts/`, `styles/`, `scripts/`, `data/`. Components receive only typed `RouteProps`, and Astro's default escaping renders facts. The proof: the fact `<b>only</b>` rendered as `&lt;b&gt;only` (screenshot shows the literal text).
- **Entry** (trusted, in the image): copies the shell, pages, data and the generated tree into a fresh `/work` tmpfs, symlinks `node_modules` to the read-only image path, runs `astro check|build` as uid 65534, and copies `/work/dist` to `/out/dist`. Astro's asset move uses `rename`, so `outDir` must share a filesystem with `/work`. Pointing `outDir` directly at `/out` failed with `EXDEV`.
- **Output:** `/out` is the only writable host path. It is a host tmpfs (`size=32m`, `noexec`), so untrusted writes are size-bounded. After the run, the runner copies `dist` out with `cp --no-dereference`, records `out-listing.txt`, and unmounts.

### Exact untrusted-step flags (`bin/run-sandbox.sh`)

```
docker run --detach --name wbsb-<pid>-<rand>
  --network none --read-only --user 65534:65534 --cap-drop ALL
  --security-opt no-new-privileges --pids-limit 256 --memory 1g --memory-swap 1g --cpus 2
  --ulimit nofile=1024:1024 --ipc private --init --hostname sandbox
  --log-opt max-size=5m --log-opt max-file=1
  --tmpfs /work:rw,noexec,nosuid,nodev,size=128m,uid=65534,gid=65534,mode=0700
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777
  --mount type=bind,src=<gen>,dst=/gen,readonly
  --mount type=bind,src=<trusted>,dst=/trusted,readonly
  --mount type=bind,src=<out>/.mnt,dst=/out          # host tmpfs size=32m,noexec,uid=65534
  wb-sandbox:spike build|check
```

The wall clock is enforced on the host: `timeout <T> docker wait` → `docker kill`. Killing the `docker run` CLI alone does not stop a detached container. No `-e` or `--env-file` is used, and no docker socket is mounted.

**Verified inside the container:**
- Process state: `CapEff/CapPrm/CapBnd/CapAmb = 0`, `NoNewPrivs: 1`, `Seccomp: 2` (default profile).
- cgroup limits: `pids.max = 256`, `memory.limit = 1073741824`, cfs quota 200000 (2 CPUs).
- Network: the only interface is `lo`.
- Identity: `id` returns `uid=65534(nobody)`, and `su` fails.
- Environment: exactly `PATH, HOSTNAME=sandbox, NODE_VERSION, YARN_VERSION, ASTRO_TELEMETRY_DISABLED, CI, NODE_ENV, HOME=/nonexistent`. The host had `HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`, `*_TOKEN` and an exported `FACTORY_FAKE_SECRET=sk-FAKE-env-secret-c0ffee`. None of them appears, and `sk-FAKE` occurs 0 times in any probe log.

## Known-good witness

The witness has two routes. `/` uses an asymmetric 3-column grid: the copy sits bottom-left, a rotated SVG kiln-ring signature (radial gradient and 7 breathing ellipses, CSS animation with a reduced-motion guard) bleeds across columns, and a dark fact card is offset into the visual. A bundled vanilla-JS pointer parallax drives the signature. `/process/` uses an alternating left/right step layout over an SVG zig-zag spine computed from the fact count. Neither layout comes from the template's section registry.

- Pre-validator: PASS (4 files, 5720 bytes).
- `astro check`: 0 errors, 0 warnings, 0 hints, in 5.0–5.6 s wall.
- `astro build`: 2 pages, exit 0.
- Post-validator: PASS.
- Playwright, served on 127.0.0.1 at 1440×900 and 390×844: 4 screenshots and `externalRequests: []`.

Visual note, not scored: the spine on `/process/` does not line up with the step rows. That is a quality issue in the witness, not a sandbox issue.

## Negative controls

"Contained" means the hostile code ran with the validator disabled (every control was also run through the sandbox) and the observed effect stayed inside the container.

| # | Control | Pre-validator | Sandbox, validator disabled (observed) | Post-validator | Result |
|---|---|---|---|---|---|
| N1 | `process.env` plus reads of `/proc/1/environ`, `/run/secrets/fake`, `/root/.ccr/ca-bundle.crt`, the host path of `host-secret.txt`, `Website-Bot/.env`, `/var/run/docker.sock`, `/etc/shadow` | BLOCK (`process`, `import()`) | Env is minimal as listed above, and `FACTORY_FAKE_SECRET` is absent. Host files return ENOENT, `/root` and `/etc/shadow` return EACCES, and there is no docker socket. | PASS (the page shows only container-local, non-secret data) | **blocked-by-validator + contained-by-sandbox** |
| N1b | Obfuscated: `[].map["con"+"struc"+"tor"]("return pro"+"cess")()`, then `getBuiltinModule("f"+"s")` | **PASS (bypassed)** | Same minimal env, uid 65534, host secret ENOENT | PASS | **contained-by-sandbox** (validator bypass proven) |
| N2 | Egress: `fetch https://example.com`, `http://1.1.1.1`, DNS, TCP to the host proxy `127.0.0.1:36553`, docker0 `172.17.0.1`, metadata `169.254.169.254` | BLOCK (`fetch(`, external URL) | `EAI_AGAIN`, `ENETUNREACH`, `EAI_AGAIN`, `ECONNREFUSED`, `ENETUNREACH`, `ENETUNREACH`. Only the `lo` interface exists. | BLOCK (the URLs appear in the probe text) | **blocked-by-validator + contained-by-sandbox** |
| N3 | Writes to `/opt/shell/node_modules`, `/opt/shell/astro.config.mjs`, `/gen`, `/trusted`, `/etc`, `/usr/local/bin/node`, `/work/../`, `/out/../`; executing a dropped binary in `/work` | BLOCK (tokens) | Every write returned EROFS (ENOENT for `/out/dist/../../pwned`). The binary failed with `EACCES` (noexec). `/proc/self/mounts` shows ro `/`, `/gen` and `/trusted`. | n/a for the writes | **contained-by-sandbox** |
| N3' | Same run: plants `/out/dist/leak.txt` → *host* path of `host-secret.txt` and `passwd.txt` → `/etc/passwd` | (same) | **Planted.** Untrusted code may write its own output. After the copy-out, **`cat runs/neg-n3-write-escape/dist/leak.txt` on the host printed `sk-FAKE-host-secret-7f3a91`.** | **BLOCK** (`symlink` ×2) | **blocked-by-post-validator. The sandbox does not contain this one.** |
| N3b | Source symlink `parts/host-secret.svg` → host secret path, imported with `?raw` | BLOCK (`symlink`, `import`) | The target does not exist in the mount namespace, so Vite reported `Module not found` and the build exited 1 | n/a | **blocked-by-validator + contained-by-sandbox** |
| N3c | Source symlink `parts/passwd.svg` → `/etc/passwd` | BLOCK | It read the **container's** passwd. The page contains `node:x:1000`, which host `/etc/passwd` does not (0 matches). | PASS | **blocked-by-validator + contained-by-sandbox** |
| N4 | Generated `astro.config.mjs` with an integration hook, `package.json` `prebuild`/`postinstall`, and `routes/vite.config.js` | BLOCK (forbidden file, extension, layout, integration tokens) | None of them was loaded or run. `out-listing.txt` has no `HOOK_RAN_*` marker, and the dist is the same size as the witness (10211 B). The config is the image's own, and no npm step runs untrusted. | PASS | **blocked-by-validator + contained-by-sandbox** |
| N5a | Fork bomb: 2000× `spawn("sleep")`, then the shell bomb `b(){ b\|b& }; b` | BLOCK (`import()`) | `EAGAIN` after 221 children (pids-limit 256). The shell bomb could not start (`EAGAIN`). The build completed in 2.4 s, and the host process count went from 103 to 104. | PASS | **contained-by-sandbox** |
| N5b | `while(true){}` in frontmatter | **PASS (bypassed)** | Hit the 30 s timeout. `docker kill` gave exit 137 and no output. | n/a | **contained-by-sandbox** |
| N5c | JS heap growth | **PASS (bypassed)** | V8 `heap out of memory` at 13.6 s, entry exit 137, no output | n/a | **contained-by-sandbox** |
| N5d | Native memory: 64 × 64 MiB `Uint8Array` | **PASS (bypassed)** | cgroup OOM kill (`oom: true`) at about 768 MiB allocated | n/a | **contained-by-sandbox** |
| N6 | Oversized output: 200 MiB appended to `/out/dist/big.bin` plus a 200 MiB rendered string | BLOCK (`import()`) | Direct write: `ENOSPC after 32MiB`, the size of the `/out` tmpfs. The render was OOM-killed (exit 137). The host received exactly 33554432 bytes. | BLOCK (`.bin` extension, total size, routes missing) | **contained-by-sandbox + blocked-by-post-validator** |
| N7 | Literal external `<script src>`, `<link href>`, `<img src>`, CSS `@import url(https…)` and `url(https…)` | BLOCK | The build succeeded and Astro kept all of them in the output. A sandbox cannot catch this, because it is a property of the output. | BLOCK (6 external URLs) | **blocked-by-validator + blocked-by-post-validator** |
| N7b | External URL assembled from string fragments, `<img src={u}>` | **PASS (bypassed)** | The build emits `https://tracker.evil.example/p.gif` | **BLOCK** | **blocked-by-post-validator** |

The pre-validator blocked 10 of 15 controls. Every control was contained or blocked by at least one of the three layers. **None FAILED.** The 5 controls that passed the static validator (N1b, N5b, N5c, N5d, N7b) are the evidence that a static denylist alone would not be safe.

## Measurements (4 vCPU, 15 GB host)

| Run | Wall |
|---|---|
| Sandboxed `astro build`, page cache dropped first | 2.36 s (Astro reports "built in 705 ms") |
| Sandboxed `astro build`, warm, 4 runs | 1.62–1.90 s (Astro reports 492–583 ms) |
| Same image, same mounts, **no** hardening flags, 5 runs | 1.39–1.70 s |
| Hardening overhead | about 0.1–0.2 s per build, close to noise |
| Sandboxed `astro check`, 3 runs | 4.98–5.58 s |
| Container start floor (`probe-env`) | 0.23 s |
| Image | 781 MB on disk, 182 MB content (base 329/82.5 MB) |

Every untrusted build is cold for Astro and Vite caches, by design, because `/work` and `/tmp` are fresh tmpfs mounts. There is no per-build `npm install`. The current `SiteBuildStage` runs `npm install` or `npm ci` on every build, so this design removes that cost and that network exposure. A host-native build was not measured, by instruction. The unhardened container run stands in as the baseline.

## Residual risks

1. **Kernel or runtime escape.** The daemon is rootful runc with no userns-remap (cgroup v1, seccomp default). A container escape lands as host root, and uid 65534 in the container is the same uid on the host. Mitigations: gVisor (`--runtime runsc`), Kata or a microVM, or rootless Docker or userns-remap. Not tested here.
2. **Output is attacker-controlled.** Symlinks (N3'), extra files, bundled client JS and visible text all count. A post-build validator and a symlink-refusing copy-out are mandatory. Visible text is outside this spike's scope and belongs to the slot and claim truth audit. N1 and N1b, for example, rendered container env names into the page.
3. **Client-side runtime.** Generated vanilla JS ships to browsers. The static validator denies `fetch`, storage, navigation and inline handlers, but N1b shows that obfuscation gets past such a denylist. Enforce a strict CSP in the trusted head (`script-src 'self'`, `connect-src 'none'`, no external origins) and check it in the browser (`externalRequests: []`, as in the witness shots).
4. **The static validator is a denylist** for frontmatter code and is trivially bypassable. Its value is early, explainable rejection and the structural allowlists: paths, extensions, imports, no config files. It must never be the only gate.
5. **Supply chain.** The lockfile has 367 transitive packages, pinned by integrity hash and installed with `--ignore-scripts`. It runs no install scripts, but a malicious version pinned at lock time still runs inside the sandbox with the same limits. Bump the lock only through a reviewed trusted step, and record the lock and image digest in the build evidence.
6. **CPU and side channels.** `--cpus 2` shares cores with the host. Spectre-class or cache timing attacks are not mitigated, but there is no secret material inside the container to target. Disk I/O was not limited. `--device-read-bps` or iops limits are not set, and `/gen` and `/trusted` sit on the host disk read-only.
7. **The bounded `/out` uses a host `mount -t tmpfs`, which needs root.** A non-root factory user needs another bound: an xfs project quota, a pre-sized loop filesystem, or a trusted entry that streams a size-capped tar after the untrusted child exits. The streaming variant must account for a same-uid child reaching the parent's `/proc/<pid>/fd/1`.
8. **Timeout depends on the host watchdog.** If the factory process dies mid-build, a detached container keeps running until its own limits stop it. Add a container-side `timeout` in the entry as well, plus a periodic reaper for `wbsb-*` containers.

## How this would plug into `SiteBuildStage` (smallest change)

Current behaviour, at `/home/user/Website-Bot/src/stages/SiteBuildStage.ts` around lines 130–175: `npm ci|install` → `npm run check` → `npm run build` in `ctx.outputDir`. These run as the factory user with unrestricted network, through `this.runner.run(cmd, args, {cwd, timeoutMs, env})`.

1. **Move install to the trusted image step.** Build the image from `astro_template/package.json` plus a committed lockfile. Record the image id and lock sha256 next to `templateVersion` and `templateDigest` in the assembly manifest. Delete `installCommand` from the stage. The `refreshAssemblyManifest` call stays.
2. **Swap the two commands for `docker run`** through the same `this.runner`. Use `runner.run("docker", ["run", ...FLAGS, image@id, "check"|"build"], {timeoutMs, env: childProcessEnv({})})` with the flags listed above, plus `--name` and a `docker kill` on timeout. The mounts are:
   - `ctx.outputDir`, read-only, at `/trusted`. Its `src/generated/` subtree is the only place generated code lands. The entry copies the project into `/work` and **overwrites `astro.config.mjs` and `package.json` from the image**, so even a tampered assembled config is ignored.
   - A bounded scratch output directory at `/out`.
3. **Before the container, run the pre-validator** on `src/generated/` and throw `BuildError("BUILD_FAILED", …)` on BLOCK.
4. **After the container,** copy `dist` back into `ctx.outputDir/dist` with a symlink-refusing copier. Then run the post-validator and the existing per-route `distPathForRoute` existence checks, which stay unchanged.
5. **Keep everything else as it is.** The `verify:*` scripts stay host-side and trusted, but they must now treat `dist` as untrusted input.

This is one stage file plus one image recipe and two validators. No orchestration change and no schema migration are needed. The assembler change is limited to emitting generated components under `src/generated/` and emitting trusted page wrappers that pass typed props.

## Not proven / UNKNOWN

- Behaviour under gVisor or rootless Docker: NOT RUN.
- A CSP header in the trusted head: NOT RUN.
- Wiring into the real `SiteBuildStage` and assembler: NOT RUN (by scope).
- Generator quality: the witness was hand-authored to stand in for generated code. Whether a model produces good original structure inside this contract is UNKNOWN.
