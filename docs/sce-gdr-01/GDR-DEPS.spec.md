# GDR-DEPS: the seven non-astro Dependabot alerts

Campaign SCE-GDR-01 follow-up, master-directed 2026-12-06. Seven open Dependabot alerts that are not astro alerts were found at the GDR-ASTRO merge (`main` `2c652fe`). They are fixed here at their source. All seven packages are transitive.

Re-list: `gh api "repos/Quantum-L9/website-bot/dependabot/alerts?state=open&per_page=100"`.

## Alerts, parents and fixes

Parent chains are as `npm ls zod minimatch glob --all` printed them before the fix (base `2c652fe`) and after it.

| Alert | Package, GHSA | Manifest | Parent chain (before) | Fix | Resolved after | First patched |
|---|---|---|---|---|---|---|
| #62 HIGH | zod, GHSA-mrhx-c7xc-m3w5 (`< 4.6.6`) | `package-lock.json` | `@quantum-l9/infisical-config` (file:) → `@infisical/sdk@5.0.2` → `zod@3.25.76`; `openai@7.57.0` (via `@quantum-l9/llm-router`) peer → same `zod@3.25.76` | scoped override `@infisical/sdk` → `zod ^4.6.7` | **4.6.7** (one copy, shared with `llm-router` and `openai`) | 4.6.6 |
| #68 | minimatch, GHSA-g3hv-75wg-m249 (`>= 7.0.0, < 11.0.1`) | `package-lock.json` | `llm-router` → `eslint@10.9.1` → `minimatch@10.2.6`; `eslint` → `@eslint/config-array@0.23.5` → `minimatch@10.2.6` | parent bump in range: `eslint` 10.16.0, `@eslint/config-array` 0.23.7 (both declare `minimatch ^11.0.5`) | **11.0.10** | 11.0.1 |
| #78 | minimatch, GHSA-c859-jr93-m5j4 (`>= 7.4.0, <= 11.0.7`) | `package-lock.json` | as #68 | as #68 | **11.0.10** | 11.0.8 |
| #80 | minimatch, GHSA-3924-r96c-gp9w (`>= 11.0.6, <= 11.0.9`) | `package-lock.json` | `llm-router` → `typescript-eslint@8.73.0` → `@typescript-eslint/typescript-estree@8.73.0` → `minimatch@11.0.9` (locked at `packages/llm-router/node_modules/minimatch`) | lockfile refresh: the stale entry is re-resolved, and `^11.0.1` dedupes onto the hoisted 11.0.10 | **11.0.10** | 11.0.10 |
| #70 | minimatch, GHSA-g3hv-75wg-m249 | `packages/validation-executor/package-lock.json` | `c8@10.1.3` → `test-exclude@7.0.2` → `minimatch@10.2.5`; `test-exclude` → `glob@10.5.0` → `minimatch@9.0.9` | scoped override `test-exclude` → `minimatch ^11.0.10` | **11.0.10** (both paths) | 11.0.1 |
| #79 | minimatch, GHSA-c859-jr93-m5j4 | `packages/validation-executor/package-lock.json` | as #70 | as #70 | **11.0.10** | 11.0.8 |
| #81 | glob, GHSA-c6wh-w8c3-cv3g (`<= 14.0.5`) | `packages/validation-executor/package-lock.json` | `c8@10.1.3` → `test-exclude@7.0.2` → `glob@10.5.0` | scoped override `test-exclude` → `glob ^14.0.6` | **14.0.7** | 14.0.6 |

After the fix, `npm ls --all` exits 0 in both packages.

### Why each fix takes the form it does

The order of preference was a parent bump within its semver range first, then a scoped override.

- **minimatch, root (#68, #78, #80): a parent bump.**
  - `llm-router` declares `eslint ^10.9.1` and `typescript-eslint ^8.70.0`.
  - `eslint` 10.16.0 and `@eslint/config-array` 0.23.7 are the in-range releases that move to `minimatch ^11.0.5` (`npm view <pkg> dependencies.minimatch`).
  - `npm update eslint @eslint/config-array minimatch` applied them.
  - `typescript-estree`'s `^11.0.1` already admits 11.0.10. Its copy stayed at 11.0.9 only because the lock pinned it under `packages/llm-router/node_modules/` from when the hoisted minimatch was still 10.x.
  - That one stale entry was dropped and npm re-resolved it, deduping onto 11.0.10.
  - A whole-tree `npm dedupe` was tried in dry run and rejected: it also moves unrelated `@aws-sdk` and `@smithy` packages.
- **zod (#62): an override, because no parent bump exists.**
  - Every `@infisical/sdk` release through the latest, 5.3.1, declares `zod ^3.23.8`.
  - The advisory has no 3.x fix (first patched: 4.6.6).
  - The override is scoped to `@infisical/sdk`'s subtree (npm's nested-override form). It targets `^4.6.7`, `llm-router`'s own range, so a single zod copy remains.
- **glob and minimatch in validation-executor (#70, #79, #81): an override, because no parent bump exists.**
  - `c8 ^10.1.3` resolves `test-exclude@7.0.2`, which declares `glob ^10.4.1` and `minimatch ^10.2.2`.
  - Even the latest `c8` (12.0.0, a major bump of a direct dependency, a non-goal here) brings `test-exclude` 8.0.0, which still declares `glob ^13.0.6` and `minimatch ^10.2.2`.
  - No release reaches the patched lines, so both are overridden under `test-exclude` only. npm applies a nested override at any depth beneath its parent, so glob 14's own minimatch is covered too.
- **Comments.** JSON has no comments. Each manifest therefore carries its GHSA note in a top-level `"//"` key, an inert npm convention. The npm overrides syntax was checked in the npm CLI documentation (Context7 `/npm/cli`, "overrides": the nested form scopes an override to a parent's subtree).

## zod 4.6.6 compatibility evidence (#62)

**Consumers and their ranges:**

| Consumer | Declares | Gets |
|---|---|---|
| `@infisical/sdk@5.0.2` | `dependencies.zod ^3.23.8` | 4.6.7, by the override |
| `openai@7.57.0` | `peerDependencies.zod ^3.25 \|\| ^4.0`, optional | 4.6.7, in range |
| `@quantum-l9/llm-router` | `dependencies.zod ^4.6.7` | 4.6.7, unchanged |

The SDK's 3.x range is the one being overridden, so its actual zod use was checked against the zod 4 migration guide.

**Docs consulted:**
- Context7 `/websites/zod_dev`: the zod 4 changelog and migration guide (https://zod.dev/v4/changelog) and https://zod.dev/v4.
- The library was resolved through Context7 `resolve-library-id` "Zod".

**What the SDK calls**, from `@infisical/sdk/lib/cjs/index.js`, which loads `zod` through `require("zod")`:
- constructors: `z.string`, `z.object`, `z.literal`, `z.number`, `z.discriminatedUnion`, `z.nativeEnum`, `z.array`, `z.union`;
- methods: `.trim`, `.min`, `.max`, `.optional`, `.describe`, `.toLowerCase`, `.default`, `.url`, `.transform`, `.refine`, `.parse`.

| zod 4 change (changelog) | SDK impact |
|---|---|
| `z.nativeEnum()` deprecated in favour of `z.enum()`, still present | 2 uses, which keep working |
| `z.string().url()` and other format methods deprecated in favour of `z.url()`, and "still exist and work as before" | 1 use, which keeps working |
| `.default()` short-circuits on `undefined`, and the value must match the output type | 2 uses: `z.array(z.string().trim()).default([])` and `z.literal("dynamic").optional().default("dynamic")`. Neither follows a transform, so input type = output type and the result is unchanged |
| `.describe()` kept "for compatibility with Zod 3" | unchanged |
| `discriminatedUnion("key", [...])` keeps the same signature | unchanged |
| removed: `.Enum` / `.Values`, `errorMap`, ZodError internals | `grep` finds none in the SDK |

Runtime check: with the override in place, `require.resolve("zod")` from `node_modules/@infisical/sdk` gives `node_modules/zod` (4.6.7). The SDK is loaded lazily by `packages/infisical-config/src/secrets.ts`. Its behaviour against a live Infisical endpoint was not exercised here: no credential, and no test calls the SDK.

## glob 14 / minimatch 11 compatibility evidence (#70, #79, #81)

`test-exclude@7.0.2` (`index.js`) uses exactly:
- `const { glob } = require("glob")`, `glob(patterns, opts)` and `glob.sync(patterns, opts)`, with `opts = {cwd, nodir: true, dot: true, posix: true, ignore?}`;
- `const { minimatch } = require("minimatch")` and `minimatch(path, pattern, {dot})`.

Those calls were run in a scratch install of `glob@14.0.7` and `minimatch@11.0.10`:
- both packages export a CommonJS entry (glob's `exports["."].require` is `dist/commonjs/index.min.js`);
- `glob.sync` is a function;
- `glob.sync` and the `glob()` promise return the same files, honouring `dot` and `ignore`;
- `minimatch` matches as before.

glob 14 requires Node `18 || 20 || >=22` and minimatch 11 requires `20 || >=22`. The package declares `node >=20`, and CI uses 22.

End to end, the package's own `c8` coverage path goes through `test-exclude` and therefore through glob 14: `npx c8 --reporter=text node --test --import=tsx test/unit/*.test.ts` exits 0 after `npm ci` in the package.

## Lockfile changes outside the fixed packages

- **Root.**
  - Removed: the nested `balanced-match` and `brace-expansion` copies that only the old minimatch versions needed.
  - Bumped by the in-range `eslint` 10.16.0 release: `file-entry-cache`, `flat-cache`, `flatted`, `keyv` and `@eslint/plugin-kit`, with new deps `cacheable`, `@cacheable/*`, `@keyv/*`, `hashery`, `hookified` and `qified`. `json-buffer` was dropped.
  - `packages/bot-interop` is recorded as 1.8.0, matching its `package.json`. The lock had a stale 1.6.0, which npm corrects on any install.
  - The four `@biomejs/cli-linux-*` entries keep their `libc` field. This environment's npm 10.9.9 drops it, so it was restored from `main`.
  - The root `node_modules/zod` entry is the same `zod-4.6.7.tgz` (same resolved URL and integrity) that `llm-router` already locked. npm 10.9.9 left the SDK's zod unresolved after the override was added to an existing lock, so the entry was added and then validated by `npm ci` and `npm ls --all`, both exit 0.
- **validation-executor.**
  - glob 10's CLI dependency tree is gone: `jackspeak`, `@isaacs/cliui` and the `string-width`/`strip-ansi`/`wrap-ansi` families.
  - `path-scurry` 1 → 3 and its `lru-cache` 10 → 11; nothing else uses `lru-cache` (`npm ls lru-cache`).
  - Added: `@isaacs/nonrecursive-glob-match`.

No source file changes, and no byte changes under `realized/`, `templates/` or `inputs/`. The PR changes exactly `package.json`, `package-lock.json`, `packages/validation-executor/package.json`, `packages/validation-executor/package-lock.json` and this spec.

## Validation (CI-equivalent, run locally)

The steps of `.github/workflows/build-and-validate.yml` that run on `pull_request`, plus `ci.yml`'s `make test-fast`, the Biome job, and the validation-executor's own install and coverage path. Environment: Node 22.23.5, npm 10.9.9, `L9_MEMORY_MODE=disabled NODE_ENV=test`, fresh `npm ci`.

| Command | Result |
|---|---|
| `npm ci --no-audit --no-fund --ignore-scripts && npm rebuild better-sqlite3` | exit 0 |
| `npm run typecheck` | exit 0 |
| `npx --no-install tsc --noEmit -p packages/validation-executor/tsconfig.json` | exit 0 |
| `node packages/validation-executor/scripts/run-bounded-tests.mjs --timeout-ms 120000 test/unit` | exit 0 |
| `npm run normalize-spec:check` | exit 0 |
| `npm run evidence:schemas` | exit 0 |
| `npm run evidence:contract-parity` | exit 0 |
| `npm run evidence:test` | exit 0 |
| `npm run site:validate` | exit 0 |
| `make test-fast` | 179/182 pass. **3 fail on an environment defect**, see below |
| `npm run provision:test` | exit 0 |
| `npm run pipeline:plan` | exit 0 |
| `npm run llm:wiring` | exit 0 |
| `node scripts/verify-launch-env.mjs --ci` | exit 0 |
| `npx --no-install biome ci .` | exit 0 |
| `cd packages/validation-executor && npm ci` | exit 0 |
| `cd packages/validation-executor && npx c8 --reporter=text node --test --import=tsx test/unit/*.test.ts` | exit 0 |

**The 3 `make test-fast` failures.** All three are in `tests/unit/site-quality-check-stage.test.ts`:
- `a clean built site passes and records the report as PASS evidence`;
- `a duplicate paragraph fails the build, naming the finding, and the ladder records FAIL`;
- `a contract's word floor changes the checker's verdict on the same built site`.

Each fails on `browserType.launch: Executable doesn't exist at /opt/pw-browsers/chromium_headless_shell-1255/…`. They are classified as an **environment defect**:
- the repository pins `playwright` 1.65.1, which wants browser build 1255;
- this sandbox provides build 1243 (`/opt/pw-browsers/chromium_headless_shell-1243`);
- CI provisions the right build with `npx --no-install playwright install --with-deps chromium` before `make test-fast`, which this sandbox's rules forbid running;
- this PR's lockfile diff contains no `playwright` or `playwright-core` entry.

The tests are not skipped or changed. The PR's CI run is the authority for them.

Full suite (`npm run site:test:local`): NOT RUN. On pull requests CI runs `make test-fast`, and it runs the whole local scope only on `schedule` or `workflow_dispatch`.
