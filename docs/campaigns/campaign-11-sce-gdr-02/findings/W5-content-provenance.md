# W5 content provenance: Replay Plumbing Co

Lane L4 (W5). This records what produced the content package used for the cross-client witness. Facts and inferences are kept separate. Decision `D-07` names this client and package; `D-19` governs fictional data.

## The package

| Field | Value |
|---|---|
| Path | `tests/quality/replay-overlay/seo-bot/05-structured-content.json` |
| sha256 | `c6d24375b90db6e825ae7f672fb667a2173f56a6157de4d510c48f3c9a36065c` (equals the CAMPAIGN.yaml `sources.website_bot_at_base` pin) |
| Shape | A recorded HTTP response: `method` POST, `path` `/api/build-intelligence/structured-content`, `status` 200, `bind` `page_content_contract`, `payload.schema`, `payload.routes`, `payload.validation`, `payload.route_evidence` |
| Seal | `artifact_type: structured_content_package`, `client_id: replay-plumbing`, `build_id: replay-build`, `producer: {repo: SEO-Bot, version: 2.1.0}`, `produced_at: 2026-11-17T00:00:00.000Z` |
| Routes | `/`: sections `hero`, `services`, `questions`, plus 4 FAQs; `/contact`: section `form` |

## FACT

1. The file was added to Website-Bot in `bc5ab7b9` (#300, 2026-11-20, "rendered-site quality gate on every PR"). The commit message describes it as "a richer structured-content overlay" used by the replay builder to render "real assembled content". `804a18b4` (#288, 2026-11-17) introduced the replay fixtures it overlays.
2. `tests/e2e-replay/replay-fixture-tree.ts:4-8` says the overlay "carries the production-volume structured content response", replacing its namesake in `fixtures/replay/` because "the committed e2e-replay response is plumbing-sized copy below the checker's word floors".
3. `fixtures/replay/replay-spec.yaml:2-4` describes the client as "An invented two-route REDESIGN business … Nothing here names a real client or a real endpoint." The site URL is the reserved `replay-plumbing.example` host.
4. The DomainSpec envelopes with the GDR-E2 generator unchanged (`npx tsx scripts/generate-semantic-spec.ts --spec fixtures/replay/replay-spec.yaml --out semantic/replay-plumbing.semantic-spec.yaml`), revision `sha256:7c9732a5…` (the source spec's own digest, equal to the CAMPAIGN.yaml pin). `validateDomainSpec` accepts it. The envelope is committed with the W5 realization, not before: committing it adds a third client to `clientIdentities`, and L7's E5 positive test currently asserts exactly two (`tests/unit/c11-enforcement-authoring.test.ts:173`, finding L4-G5). The source is unchanged, so the envelope regenerates byte for byte.
5. No SEO-Bot run record, request id or response log for `build_id: replay-build` exists in this repository.

## INFERENCE

- The package is a committed, response-shaped test fixture for an invented business. It was not captured from a live SEO-Bot call. Its seal states the shape SEO-Bot would produce, not an attested SEO-Bot run.
- It can stand as a **pinned witness input labelled as a fixture** (`D-19`): it is digest-pinned, it never reaches a commercial site, and W5 asks only whether a dissimilar client realizes through the same capabilities. It cannot stand as evidence of SEO-Bot content authority for a real client.

## Decision applied

- The package is used for W5 as found, pinned by sha256, and labelled a fixture in the presentation spec header and in the compile request. The `D-07` fallback (`supplementalinsurancepros_com`) is **not** applied: that client has no content package, so it could not show that every content section renders.
- W5 is blocked on the gaps in `L4-realization-gaps.md`, not on this package.
