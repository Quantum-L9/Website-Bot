# Campaign 10 handoff: Website Intelligence Realization (2026-12-04)

Campaign 10 is in **discovery and concept proof**. Nothing in it changes product code. Discovery lanes A0 and A1 are done, the A2 concepts are built, Concept D was built overnight, and two feasibility spikes ran: the factory seam and the build sandbox. No lane has been admitted, nothing has been merged, no provider spend occurred, and nothing was deployed. This document and `campaign-10/` are the handoff for the next CTO session and the record for the independent auditor (lane Z1).

CTO mode was **BLOCKED** for the whole session. The projection `l9.projection/identity-attribution@1` was STALE (`NOT_CURRENT_AT_AUTHORITY_MAIN`), so the work ran under the plain persona and cites no projection semantics.

## 1. Where to start

| Read first | File |
|---|---|
| Current decision request and evidence summary | [`campaign-10/MORNING_PACKET_CONCEPT_D.md`](campaign-10/MORNING_PACKET_CONCEPT_D.md) |
| Independent critique and verification of Concept D | [`campaign-10/INDEPENDENT_CRITIQUE_D.md`](campaign-10/INDEPENDENT_CRITIQUE_D.md) |
| First packet (A0 baseline, blockers, A1, A2) | [`campaign-10/DECISION_PACKET_A0-A2.md`](campaign-10/DECISION_PACKET_A0-A2.md) |
| Factory seam proof (AT1–AT3, AT6) and the prototype diff | [`campaign-10/FACTORY_PROOF.md`](campaign-10/FACTORY_PROOF.md); the diff is `campaign-10/factory/seam.diff` inside `evidence-source.tar.gz` (byte-exact) |
| Build sandbox spike | [`campaign-10/SANDBOX_SPIKE.md`](campaign-10/SANDBOX_SPIKE.md) |
| Reference evidence (A1) | [`campaign-10/A1_REFERENCE_DOSSIER.md`](campaign-10/A1_REFERENCE_DOSSIER.md), [`campaign-10/A1_SUPPLEMENT.md`](campaign-10/A1_SUPPLEMENT.md) |
| Concept write-ups | [`CONCEPT_A.md`](campaign-10/CONCEPT_A.md), [`CONCEPT_B.md`](campaign-10/CONCEPT_B.md), [`CONCEPT_C.md`](campaign-10/CONCEPT_C.md), [`CONCEPT_D.md`](campaign-10/CONCEPT_D.md) |
| Builder briefs | [`CONCEPT_BRIEF_SHARED.md`](campaign-10/CONCEPT_BRIEF_SHARED.md), [`CONCEPT_D_BRIEF.md`](campaign-10/CONCEPT_D_BRIEF.md) |
| Live Concept D (production) | https://quantum-ai-partners.vercel.app (section 7) |

The packets cite paths under `/tmp/claude-0/s/252369128677/scratchpad/`, which was the session scratchpad. Each such path maps to the same relative path inside the archives below, under the `campaign-10/` prefix.

## 2. Evidence archive (byte-preserving, no media)

The full non-media tree is archived so that repository formatters cannot rewrite it. To verify the archive, compare its digest with [`campaign-10/ARCHIVES.sha256`](campaign-10/ARCHIVES.sha256), then extract it with `tar xf evidence-source.tar.gz` outside this repository. The capture scripts cannot run inside this tree; the regeneration bullet below says where to extract them and how Playwright resolves.

`evidence-source.tar.gz` contains:
- concepts A, B, C and D plus the slice: site code, tools (build, capture and prove scripts), `proof/` JSON (results, traceability, static-SVG reports) and JS-off evidence as JSON;
- the factory harness, outputs, `out/evidence.json` and interop fixtures;
- the sandbox Dockerfile, runner, validators, cases, run logs and lockfile;
- the independent checks (`review-D/checks/checks.js` and their JSON outputs);
- the A1 dossier JSON, raw data and scripts.

**No images or videos are published.** Every screenshot, contact sheet and webm recording is left out to keep the PR small, and so are the site's image assets, such as the logo JPG. Instead:
- Concept D is live at https://quantum-ai-partners.vercel.app (section 7). Its served bytes were read back and match the source.
- [`campaign-10/MANIFEST-originals.sha256`](campaign-10/MANIFEST-originals.sha256) lists the sha256 of all 1,432 original scratch files, every image and video included.
- [`campaign-10/image-map.tsv`](campaign-10/image-map.tsv) lists the original path and digest of each of the 402 screenshots.
- The screenshots and recordings can be regenerated only from an extraction outside this repository. The root `package.json` declares `"type": "module"`, and `campaign-10/concepts/D/tools/capture.js`, `prove.js`, and their helpers use CommonJS `require` with no `package.json` of their own. Running them inside this tree fails with `ReferenceError: require is not defined in ES module scope` before Playwright or Chromium starts. Extract `evidence-source.tar.gz` into its own directory. From the extracted `campaign-10/concepts/D`, install Playwright so `require('playwright')` resolves there (`npm install playwright`, then `npx playwright install chromium`), copy the logo JPG from the live site or from the baseline, and run `node tools/capture.js` and `node tools/prove.js` (both scripts say to run from `concepts/D`). To extract inside this repository instead, add `{"type":"commonjs"}` as `campaign-10/concepts/D/package.json` before those commands and install Playwright in that same directory. Do not add that file to the byte-exact archive.

### Deliberately not published, recorded by digest in the manifest

| Not published | Why |
|---|---|
| A1 third-party reference screenshots and videos (Palantir, Baseten, Modal, NVIDIA App, Linear, Mintlify, Vercel, supplemental Behance and others) | This repository is public, and those captures are third-party pages. The dossier text, its JSON and the capture scripts are published, so the captures can be re-acquired. |
| Campaign pack `Website-Intelligence-Realization-v1.0` and the operator supplement `QAP-Concept-D-Overnight-Visual-Pack` | Operator-supplied inputs, held by the operator |
| Baseline replay site and baseline gallery | Already a deployed preview artifact (`dpl_Dcg1p6L6mobh2d1zKTqb8VGBdLMG`) and reproducible from `fixtures/replay-qap` |
| `factory/wb` and `factory/pristine` | `git archive` exports of Website-Bot `0e4b0a1`; `factory/seam.diff` in the archive is the delta |
| `review-D/work` | The critic's copy of Concept D, used for the re-run |
| `sandbox/runs/neg-n6-oversize/dist/big.bin` | A deliberately oversized negative-control output, recorded by digest only |
| `node_modules` | Reproducible from the lockfile digest in `SANDBOX_SPIKE.md` |
| All screenshots, contact sheets, webm recordings and site image assets | Kept out to keep the PR small. Concept D is live; digests are in the manifest |
| `sandbox/image/deps-ca.crt` | The build container's proxy CA certificate: environment internals |

A scan of the published tree for credential patterns and personal data found nothing.

## 3. State by lane

| Lane | State | Evidence |
|---|---|---|
| A0 baseline | Done: pins verified, interop digest `203fd657…` recomputed identical in both bots, pack 44/44 sha256 | `DECISION_PACKET_A0-A2.md` |
| A1 references | Done: 7 references, 113 screenshots plus temporal frames, plus a supplement | `A1_REFERENCE_DOSSIER.md` |
| A2 concepts | Done: A Orbital, B Atlas, C Signal-to-action, and the slice (41/41 proofs) | `CONCEPT_A.md`–`CONCEPT_C.md` |
| Concept D (operator supplement) | Built. The builder's proof is 104/104, and an independent re-run is also 104/104. Design defects are open (section 4). | `CONCEPT_D.md`, `INDEPENDENT_CRITIQUE_D.md` |
| Factory seam (I1/I2 feasibility) | AT1 and AT2 SURVIVED. AT3 is INCONCLUSIVE and leans BROKEN: the closed vocabulary works as a preset catalogue. AT6 SURVIVED as a prototype. Astro was not run. | `FACTORY_PROOF.md` |
| AT4 reference replay | BROKEN as planned: any QAP spec change breaks the seo-bot/03 seal, and reference fetches are denied at the boundary. The fix is a separate `fixtures/replay-qap-references/` set. | `FACTORY_PROOF.md`, `MORNING_PACKET_CONCEPT_D.md` |
| Sandbox | FEASIBLE: 15/15 hostile controls contained. The symlink copy-out finding means production must refuse symlinks. Residual risk: Docker runs as root with no userns. | `SANDBOX_SPIKE.md` |
| T1/T2 SEO, Q1 assurance, D1–D3, M1, O1, O2, P1, L1 | Not started. The scope and blockers are in the first packet. | `DECISION_PACKET_A0-A2.md` |

## 4. Open Concept D defects (all verified by an agent independent of the builder)

1. At 320×640 the hero "Get AI Here" sits 6–7 px under the dock on home and CRM.
2. The logo JPG's black square is visible on the lighter CRM and RevOps heroes and in every footer. The logo bytes are locked, so the fix is to darken the field behind it.
3. Inner-route first viewports look alike. Each route's identity appears only below the fold.
4. Home, RevOps and How It Works repeat the same four-block ending, with "Get AI Here" three times per route.
5. Graph edges cross some off-path labels; the zero-overlap proof covers only label against label.
6. Three typefaces are in use; RevOps has an arc line through the invite text; the mobile menu panel is too translucent.
7. There are 10 non-baseline interface strings, which need operator sign-off.

## 5. Blockers and decisions owed by the operator

These are numbered in `MORNING_PACKET_CONCEPT_D.md`:

1. Approve D as the target, with the fixes in section 4.
2. Approve the architecture: a trusted shell plus a sandboxed generated presentation body, one ADR under WBV2-020, and the write envelope.
3. Approve installing Chromium 1255 (B2).
4. Sign off the interface labels.
5. Optional: a capped spend authority to test model-generated presentation inside the sandbox.
6. Optional: Scrap Management facts for the second brief.

These standing blockers come from the first packet:
- **B1:** the six `*_INFISICAL_*` bot identities are absent.
- **B3:** there is no aggregate spend cap.
- **B4:** there is no preview publish authority, and auto-promotion is a risk.
- **B5:** the CTO projection is stale.

## 6. Rules for the next session

- No merge, spend, preview, production or DNS change without express operator authorization.
- Publication is only through `make pr`.
- The hand-built concepts are design targets, not factory output. Do not present them as pipeline-generated.
- Model-generated presentation does not exist yet.

## 7. Production deployment of Concept D (2026-12-04, operator-authorized)

The operator asked for the new site to be pushed to Vercel, overwriting the old one if necessary.

| Item | Value |
|---|---|
| Project | `quantum-ai-partners` (`prj_lFpETpP7YTEw418Qpqpi34cvsfIB`, team `igor-beylins-projects`) |
| New deployment | `dpl_FzX5HkdvNXLFYKN8qdXmX8zX7dJJ`, target **production**, READY |
| Aliases now serving it | `quantum-ai-partners.vercel.app`, `quantum-ai-partners-igor-beylins-projects.vercel.app` |
| Content | `concepts/D/site` (16 files, tree digest `948e313a8f1e54b0`), deployed as a static upload with no build step |
| Readback | 5 routes plus the logo and graph.js return 200 with bytes identical to the source; 1 h1; 0 console errors |
| Previous deployment | `dpl_Dcg1p6L6mobh2d1zKTqb8VGBdLMG` (the baseline replay, preview only) is untouched. Rollback means aliasing it, or promoting it. |
| Not changed | Custom domains or DNS (the project has none), environment variables, project protection |

The open Concept D defects in section 4 are live on this deployment.
