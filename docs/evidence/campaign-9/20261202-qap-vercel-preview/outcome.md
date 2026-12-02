# QAP Vercel preview — 2026-12-02

## Result

The validated Quantum AI Partners site is deployed as a **public Vercel preview**:

**https://quantum-ai-partners-52oasb8y5-igor-beylins-projects.vercel.app**

| Field | Value |
|---|---|
| Vercel project | `quantum-ai-partners` (`prj_lFpETpP7YTEw418Qpqpi34cvsfIB`, scope `igor-beylins-projects`) |
| Deployment | `dpl_Dcg1p6L6mobh2d1zKTqb8VGBdLMG`, target **preview**, state `READY` |
| Artifact | `qap-replay`, dist digest `d39a613aa2c3478ca51ebe752a800c4af8ede2c839319c93ae05420f51d61403` |
| Source | `/home/ubuntu/l9/worktrees/website-bot-cta/build/qap-record/run-C4YK0J/site/dist` |
| Routes | `/`, `/crm-transformation`, `/revops`, `/how-it-works`, `/contact` |
| Screenshots | 20 (5 routes × desktop/mobile × fold/full), `gallery.html` |
| Provider spend this deployment | $0.00 |
| Cap | $10.00 |

## What was deployed

The artifact is the validated `qap-replay` build recorded in the campaign-9 post-merge gallery evidence. It was **not** regenerated for this deployment: the directive's live harness requires six Infisical runtime identities that are not present in this environment (the configured connector sees only Cursor-Governance, l9-cognitive-runtime, l9-deploy and l9-graphite-memory). The operator then instructed not to use Infisical and to probe Vercel for the deployment information, so the existing validated artifact was deployed unchanged.

This is therefore a **faithful preview of the validated build**, not a fresh live generation. The live build itself remains unexecuted.

## Route verification

All five routes return HTTP 200 and are byte-identical to the local validated `dist` when fetched with a cache-busting query (the plain preview URL may include Vercel's preview feedback script on the root document):

| Route | Status | Title | Exact match |
|---|---|---|---|
| `/` | 200 | CRM Transformation & AI RevOps \| Quantum AI Partners | yes |
| `/crm-transformation` | 200 | CRM Transformation \| Quantum AI Partners | yes |
| `/revops` | 200 | AI RevOps \| Quantum AI Partners | yes |
| `/how-it-works` | 200 | How It Works \| Quantum AI Partners | yes |
| `/contact` | 200 | Start the Conversation \| Quantum AI Partners | yes |

The site-quality report for the artifact is `PASS` (5 pages, 0 failures, 0 warnings). The rendered-site validation report is `PASS` for the same five routes.

## Production-safety note

Vercel's first-deployment rule auto-promoted the initial direct upload to production. That deployment (`dpl_ABcSdzBcL9VQNGnHn1PWirKa2yWk`, then `dpl_Q6QGya1kfrq8rCwsCHhVBieRmiue`) was deleted. The only remaining deployment is the preview above (`target: null`/preview); no production alias remains. Vercel Authentication was disabled on this dedicated static project so the preview is publicly viewable.

## Visual review

The 20 deployed-site screenshots confirm the earlier post-merge assessment:

| Priority | Finding | Evidence |
|---|---|---|
| P1 | The How It Works section "An illustrative relationship graph" promises a graph but renders no graph. | `how-it-works--desktop--full.png` |
| P2 | Inner pages carry no imagery and leave substantial right-side empty space at desktop width. | `crm-transformation--desktop--full.png`, `revops--desktop--full.png` |
| P3 | The contact page is email-only, with no form; honest but thin. | `contact--desktop--full.png` |

Strengths: consistent dark-purple identity, a single **Get AI Here** CTA on every route, the home relationship-graph illustration, legible mobile folds, and consistent navigation/typography.

## Spending

See `spending.md`. This deployment made no paid provider calls. The artifact's recorded build economics show $0.0132 of LLM spend for the original `qap-replay` build; that amount was not incurred by this preview deployment. No DataForSEO purchases and no image generation were made.

## Remaining work

- The directive's fresh live build (with the SEO-Bot runtime and the combined $10 cap) was not run; the six runtime identities are still needed for it.
- P1–P3 visual findings remain; fixing them requires an offline template change, a rebuild, deterministic re-validation and a new preview deployment.
- No production promotion, DNS change or visual baseline is proposed; operator feedback is the next gate.
