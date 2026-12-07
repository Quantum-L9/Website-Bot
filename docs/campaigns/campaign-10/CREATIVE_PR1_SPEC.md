# Campaign 10: creative realization PR 1 spec (build sandbox, trusted shell)

**Status:** builder spec for lane `c10-creative-pr1`. Standing hold: no paid or live model call. The OD-10 recorded generation is not part of this PR.

| Field | Content |
|---|---|
| Decision record | [ADR-0023](../../adr/ADR-0023-generated-presentation-in-trusted-shell.md), Accepted 2026-12-04, option (c) (#403) |
| Plan | [`CREATIVE_REALIZATION_PLAN.md`](CREATIVE_REALIZATION_PLAN.md) §4, PR 1, read at #403 head `361234e` |
| Base | Website-Bot `origin/main` `96eaea7` (#401 merged) |
| Spike | `SANDBOX_SPIKE.md` and `evidence-source.tar.gz` (`campaign-10/sandbox/`) on #399 |
| Operator approvals used | OD-1, OD-2, OD-3, OD-4, OD-5, OD-6 (the build-sandbox `Dockerfile` and runc), OD-7 |

## Acceptance criteria from the accepted plan (verbatim, §4 PR 1)

**Paths**
- `build-sandbox/image/Dockerfile` (needs OD-6 approval) and `build-sandbox/image/entrypoint.sh`;
- `src/build-sandbox/runner.ts`, `prevalidate.ts`, `postvalidate.ts` and `copy-out.ts`;
- `src/stages/SiteBuildStage.ts`;
- `src/stages/SiteAssemblerStage.ts` (CSP header and meta, generated `vercel.json`, per OD-4);
- `astro_template/src/layouts/BaseLayout.astro`, `astro_template/astro.config.mjs` and the shell stylesheets. They externalize:
  - the design-token `style` attribute (`:161`);
  - the inline `@font-face` block (`:177`);
  - `inlineStylesheets: "never"`.
- `src/stages/PostHogSnippetStage.ts`: its inline bootstrap becomes a shell-owned static script configured by `data-` attributes (ADR-0023 §1, CSP);
- `config/stage-version-manifest.json`.

**Change**
- Install moves into the trusted image.
- `check` and `build` run under the spike flags with dual timeouts and a reaper.
- Copy-out refuses symlinks.
- The image id and lockfile digest are recorded in the assembly manifest.
- The current registry body is the only input, so **the oracle is an unchanged rendered result**:
  - `rendered-site-validation` passes;
  - `site-quality-check` passes;
  - `discoverability-gate` passes;
  - the replay `dist` is identical between two sandboxed builds.

**Tests**
- `tests/unit/build-sandbox-controls.test.ts` covers the 15 spike controls plus N3'. Each must be blocked or contained.
- `tests/unit/build-sandbox-copy-out.test.ts` covers symlinks, devices and FIFOs.
- `tests/e2e-replay/build-sandbox-replay.test.ts` builds the replay fixture with the overlay and checks the digest twice. It runs in CI in `npm run e2e:replay` (job "E2E replay — REDESIGN local-proof").
- The CSP is asserted through `externalRequests` in `rendered-site.ts`.
- The registry build records zero `securitypolicyviolation` events, with analytics configured and without it.
- The post-validator rejects an inline `<script>` that is not JSON-LD, an inline `<style>`, and a `style=` attribute.

**Cost per build:** $0. It removes the per-build `npm install` and the network exposure.

## Additional acceptance criteria (CTO ASSIGN, 2026-12-04, verbatim)

- The trusted-shell boundary is enforced in code. Generated output cannot change any of the following, and tests prove it:
  - head metadata, canonical, robots, sitemap and JSON-LD;
  - navigation, the logo bytes and the accessibility floor;
  - CSP;
  - the discoverability gate.
- Content authority: generated presentation consumes accepted content verbatim. A test shows that injected copy, FAQ or claim text from the generated body is rejected.
- Fallback policy per OD-2: a declared `registry` mode is recorded in evidence and fails creative acceptance. A silent preset fallback is impossible, and a test proves it.
- Nothing QAP-specific is in product code.

## Design (lane-local decisions)

1. **One trusted image.** `build-sandbox/image/` installs the template's pinned dependencies (`astro_template/package.json`) from a committed lockfile with `npm ci --ignore-scripts`. Only the dependency stage has network. The runtime stage copies `node_modules`, deletes `npx` and `corepack`, makes the tree root-owned and not group- or world-writable, and runs as uid 65534. The image id and lockfile sha256 are recorded with every build.
2. **The untrusted step.** `runner.ts` runs `check` and `build` through the existing `CommandRunner` seam, with the spike's flags:
   - `--network none --read-only --user 65534:65534 --cap-drop ALL`;
   - `--security-opt no-new-privileges --pids-limit 256 --memory 1g --cpus 2`;
   - `noexec` tmpfs mounts, no environment variables and no docker socket;
   - the assembled project mounted read-only.

   The wall clock is enforced twice: the host kills the container, and the entry wraps Astro in its own timeout. A reaper removes leftover `wbsb-*` containers.
3. **Bounded output without root.** The entry writes `dist` as a size-capped tar to stdout after Astro exits. The host extracts it through `copy-out.ts`, which accepts only regular files and directories within the size and count caps. It refuses symlinks, hard links, devices, FIFOs, sockets, absolute paths and `..`. No host mount and no root are needed (spike residual risk 7).
4. **Validators.**
   - `prevalidate.ts` is the spike's static first filter, ported to TypeScript. It applies to any generated tree, and PR 1 runs it on `src/generated/` when present.
   - `postvalidate.ts` is the authority on the built bytes. It checks:
     - the output envelope;
     - external URLs;
     - inline `<script>` other than JSON-LD, inline `<style>` and `style=`;
     - **shell integrity:** head, navigation, footer, logo and JSON-LD equal the shell reference render;
     - **text authority:** every visible string in the body slot is accepted content or an approved interface label.
5. **CSP.** `SiteAssemblerStage` emits the policy as a `vercel.json` header and as a meta tag. The shell's inline code is externalized: the design-token style attribute, the inline `@font-face` block, and the PostHog bootstrap, which becomes a static script configured by `data-` attributes. PostHog's host is the single declared origin until the first-party proxy lands (OD-4).
6. **Presentation evidence (OD-2).** Every build records `presentation.source`. Without a generator in PR 1 that is always `registry`, whether declared by the spec or not, and the creative-acceptance verdict for `registry` is `FAIL`. No code path renders a preset while reporting `generated`.

## Open scope questions (raised to the CTO 2026-12-04)

1. Editing the CI workflows that run `SiteBuildStage`, so they build the trusted image and have Docker.
2. An explicit `SITE_BUILD_ISOLATION=host` for non-publishing modes, recorded loudly and never automatic. The alternative is to fail closed everywhere without Docker.
3. Minimal additive evidence fields outside the PR 1 path list: `AssemblyManifest.ts`, and a `presentation.mode` DomainSpec field in `BuildContext.ts`.

## Decisions during review (2026-12-05)

- **No generated JavaScript** (CTO answer on #406). The envelope drops `scripts/` and `.js`. The pre-validator refuses `<script>` of any kind, `client:` directives, event handlers and `javascript:` URLs. The trusted-shell boundary refuses any JavaScript file the generated body adds or changes, and any event handler or script URL in the slot.
- **Allowlists, not denylists** (audit findings AUDIT-406-1 to 406-5). These cover visible-text units, slot elements, generated CSS declarations and selectors, and SVG without text. Recorded as PR 2 requirements in `CREATIVE_REALIZATION_PLAN.md`.
