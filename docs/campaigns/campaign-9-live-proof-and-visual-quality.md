# Campaign 9: live proof, visual quality, one cost report

Opened 2026-12-01. Scope: `Quantum-L9/Website-Bot`, `Quantum-L9/SEO-Bot`. Predecessor: `campaign-8-closeout.md`. This document is the campaign specification; coding agents do not edit it.

## 1. Where Campaign 8 left things

Every Campaign 8 lane is merged and the offline proof is green (QAP replay 8 of 8). Three things are not established:

| Gap | Evidence |
|---|---|
| A live QAP build has never completed | `docs/evidence/campaign-8/20261201-live-1`, `20261201-live-2`: both stopped in a gate, on different defects, each since fixed (SEO-Bot #191, #193; Website-Bot #367) |
| Nothing shows the built site looks good | No live run reached visual QA or the blind judge. The replay answers visual QA with a hand-written verdict. Rendered-site validation proves layout mechanics, not quality. Passing every check is absence of defects, not a professional, distinctive or persuasive site |
| A build's true cost is not visible in one place | Website-Bot's build economics read 0 USD for both live runs because the spend was SEO-Bot's DeepSeek calls, which that record does not include. The 10 USD per-build cap therefore bounds Website-Bot's ledger, not the two bots together |

## 2. Objective and definition of done

Each item is proven separately, with evidence under `docs/evidence/campaign-9/`.

1. **Live:** two consecutive capped QAP local-proof runs against real DeepSeek complete, with every gate running and both judges producing reports.
2. **Seen:** desktop and mobile screenshots of all five QAP pages, produced from the offline replay at no provider cost, are in front of the operator with an assessment against the criteria in section 5.
3. **Approved baseline:** once the operator approves a design, those screenshots are the visual-regression baseline and a change that moves them fails the regression check.
4. **Costed:** one build-level cost report covers both bots and every provider, including failed and resumed runs, and the build cap is stated truthfully against it.
5. **Repeatable:** the live run is a committed, hand-run harness that writes its own evidence record, not a scratch script.

Out of scope: production deployment, DataForSEO research, image generation for QAP (the spec disables it), new product features, raising the content-repair bound, weakening or downgrading any gate.

## 3. Operator decisions (2026-12-01)

| ID | Decision |
|---|---|
| D9 | Live runs continue without a new approval for up to 10 further runs, on these conditions: no DataForSEO; each run gets further than the last or uncovers a defect to fix; the CTO stops and reports when a run does neither. Expected cost is under 1 USD a run |
| D10 | This session is the CTO for the Website-Bot and SEO-Bot lane and owns its coding agents. There is no master CTO and no other operator in this lane |
| D11 | Pool for this session: at most four coding agents and one audit agent |
| D12 | Visual quality is judged by the operator from real screenshots. Machine judges inform that judgement; they do not replace it. The approved design becomes the regression baseline |
| D13 | Design, template and layout iteration use the offline replay and local rendering. Accepted intelligence and content artifacts are reused; paid generation is not repeated for a visual change |
| D14 | Carried from Campaign 8: judges stay advisory while the bots are in development and must emit critiques with locations and reasons; a page's builder instructions are guidance, not required copy; text the client's spec states verbatim may repeat across pages |

## 4. Lanes

| Lane | Kind | Repo | Work | Depends on |
|---|---|---|---|---|
| VIS-1 | coding | Website-Bot | A hand-run command builds the five QAP pages from the replay and captures full-page screenshots at desktop and mobile widths. It writes a gallery page, the screenshots and an assessment note under `docs/evidence/campaign-9/`. No provider call | none |
| VIS-2 | coding | Website-Bot | After the operator approves: record the approved screenshots as the visual-regression baseline through the existing engine (`src/validation/visual-regression.ts`), with a documented re-baseline step that needs a named approval | VIS-1, operator approval |
| COST-1 | coding | both | One build-level cost report: Website-Bot reads SEO-Bot's run evidence (`docs/RUN_LLM_AUDIT_V1.md` in SEO-Bot) for the runs a build made and merges it with its own ledger, per provider and per pass, including failed and resumed passes. The build cap is enforced or reported against the combined figure, and the report says which | none |
| LIVE-H | coding | Website-Bot | The live local-proof harness as a committed, hand-run acceptance tool beside `scripts/acceptance/infisical-boot`: boots SEO-Bot from its Infisical identity, runs Website-Bot against it, scrubs every secret from output, writes the evidence record itself, and supports reuse of accepted artifacts per D13 | COST-1 for the cost section of the record |
| LIVE-F | coding | both | Standing repair lane for defects the live runs uncover. One defect per assignment, fixed at the producer, with a unit test built from the live evidence | each live run |
| AUD-1 | audit | both, read-only | Before the CTO merges a lane pull request: an independent read of the change against this document, the converged rules and the repository's ADRs. It reports whether a gate, test or bound was weakened, whether the fix is at the true cause, and what the change does not prove. It writes no code and merges nothing | each lane pull request |
| INT | CTO | both | Live runs under D9, integration on the combined revision, evidence. Never delegated | lanes as they merge |

Path ownership is disjoint by lane. `config/stage-version-manifest.json` is regenerated, never hand-merged; a manifest-only overlap between open pull requests is sequenced by merge order.

## 5. Visual assessment criteria (VIS-1, D12)

The assessment note scores each page, desktop and mobile, with what was seen and where:

- visual identity and typography: does it look like one deliberate brand, or a default template;
- hierarchy and spacing: is the most important thing on each page the most prominent;
- consistency and originality across the five pages;
- mobile presentation: nothing clipped, crowded or reduced to an afterthought;
- credibility and conversion: would a buyer trust it and know what to do next.

The note separates defects (something is broken) from weaknesses (it works and is generic). A page with no defects can still fail this assessment.

## 6. Gates

| Gate | Passes when |
|---|---|
| G1 | A live run completes once |
| G2 | The next live run also completes; both judges produced reports with findings and reasons |
| G3 | The operator has seen the screenshots and either approved a design or named what must change |
| G4 | The cost report for both G1 and G2 runs matches the providers' own records within a stated tolerance, or says why it cannot be checked |

## 7. Risks

- **Each live run finds a new intermittent defect.** Expected; D9 bounds it at ten runs and requires progress each time.
- **A green live run is read as visual approval.** It is not; G3 is separate and is the operator's.
- **The cost report trusts SEO-Bot's own figures.** G4 checks them against the provider record once.
- **A fix weakens a gate to get green.** AUD-1 reads every lane pull request for exactly this before merge.

## 8. Evidence

Every build run, live or replay, failed or passed, is recorded under `docs/evidence/campaign-9/<YYYYMMDD>-<run-id>/outcome.md` in the format of `docs/evidence/README.md`. Screenshots are committed as evidence for VIS-1. No secret, token or key appears in any record.
