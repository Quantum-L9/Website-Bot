# Campaign 10: QAP production website launch (2026-12-04)

**Result: PARTIAL.** Vercel is ready to serve Concept D on `www.quantumaipartners.com`. The DNS cutover is **blocked**. The zone is hosted on Cloudflare, and the Cloudflare credential available to this surface has no permission on that zone. The official domain still serves the previous site.

| Field | Content |
|---|---|
| Run | `20261204-production-launch`, 2026-12-04 13:35 to 13:50 UTC, Claude Code web session (operator-authorized launch) |
| Purpose | Make the existing Concept D site publicly reachable on the official QAP domain |
| Revisions | Website-Bot `origin/main` `0e4b0a1`. Concept D source: `evidence-source.tar.gz` on PR #399 head `2363ed4`, sha256 `f8289cbc…ed0`, which matches `ARCHIVES.sha256` |
| Mode and input | Static upload with no build step, the same method as the recorded deployment. No provider spend and no generation. |

## 1. Identity of the existing deployment

Before any change, `dpl_FzX5HkdvNXLFYKN8qdXmX8zX7dJJ` was the project's latest production deployment (READY) and served both `.vercel.app` aliases. All 15 archived Concept D files were read back from `https://quantum-ai-partners.vercel.app` and matched the archive byte for byte. The logo is not in the archive. Its live bytes (`0da4b5b1…9b02`) match the `concepts/D/site/assets/global-logo.jpg` digest in `MANIFEST-originals.sha256`.

## 2. Launch-blocking defects corrected (deployment receipt)

The verified artifact had no canonical links, no `robots.txt` and no `sitemap.xml` (both returned 404). The launch criteria require all three. The patch is purely additive: one `<link rel="canonical">` per route, plus the two new files. No other byte changed. See `receipts/launch-patch.diff`.

| Item | Value |
|---|---|
| Project | `quantum-ai-partners` (`prj_lFpETpP7YTEw418Qpqpi34cvsfIB`), team `igor-beylins-projects` (`team_SXOgC8vBypRPqoE3GrT6GRB6`) |
| **Production deployment** | **`dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd`**, target production, READY, 18 files (`receipts/deployed-files.sha256`) |
| Readback | All 18 files return 200 from `quantum-ai-partners.vercel.app`, byte-identical to the deployed tree |
| Project protection | Password, Vercel Authentication (SSO) and trusted IPs are all **disabled**. Production needs no Vercel login. No protection setting was changed. |

## 3. Domain state

| Hostname | Vercel project domain | Live DNS (Cloudflare, proxied) | Serves Concept D? |
|---|---|---|---|
| `www.quantumaipartners.com` | Added, verified, primary | A `104.21.16.1`, `104.21.32.1` (Cloudflare proxy, previous Express site behind it) | **No, DNS is not cut over** |
| `quantumaipartners.com` | Added, verified, 308 redirect to `www` | A/AAAA Cloudflare proxy | **No, DNS is not cut over** |

Vercel reports both hostnames as `misconfigured: true` because they still resolve to Cloudflare. TLS certificates are issued after DNS points to Vercel.

The existing apex is already broken: `https://quantumaipartners.com/` returns 308 to itself in a loop on the current host. After the cutover, Vercel's apex-to-www redirect replaces it.

### Blocker

- The nameservers are `alexandra.ns.cloudflare.com` and `thaddeus.ns.cloudflare.com`.
- The bound `CLOUDFLARE_API_TOKEN` is valid and active. It sees one account, but `zones` returns 0 results, both unscoped and account-scoped, and permission reads return 9109.
- So no DNS change was made.
- The Vercel DNS tools cannot edit this zone: `serviceType: external`, and the domain is not in the Vercel team.

### DNS changes required (no change made yet)

| Action | Name | Type | Value | Proxy |
|---|---|---|---|---|
| Replace existing www A records | `www` | CNAME | `e76d4127c336a2b4.vercel-dns-017.com` | DNS only (grey) |
| Replace existing apex A/AAAA records | `@` | A | `216.198.79.1` | DNS only (grey) |
| | `@` | A | `64.29.17.1` | DNS only (grey) |
| Leave untouched | MX ×5 (Google), SPF TXT, `google-site-verification` TXT, `_dmarc`, `google._domainkey`, the SPF include zone | | | |

The records must be **DNS only**, not proxied. Under the Cloudflare proxy, Vercel cannot issue a certificate or route the request. The Vercel values come from `get_domain_config` (rank 1).

## 4. Anonymous-access verification

The test ran in a fresh Playwright Chromium context with no cookies, no auth and no Vercel session, at 1440×900 and at 390×844 with mobile touch, against the production deployment. Output: `receipts/anonymous-access.json` (first run, 13:42 UTC). After review, the script was rewritten as an ES module, `receipts/anonymous-access.mjs`, because this repository sets `"type": "module"` and the first CommonJS version could not run here. The rewrite also checks the logo after scrolling. It was re-run against the same deployment, and the results match: `receipts/anonymous-access-rerun.json`. To run it with the repository's pinned Playwright, Chromium 1255 is needed (blocker B2). Otherwise set `CHROMIUM_PATH` to an installed Chromium.

| Check | Result |
|---|---|
| 5 routes × 2 viewports | 10/10 return 200, 1 h1 each, no Vercel login wall |
| Desktop and mobile navigation (dock links, mobile menu) | 8/8 clicks reach the target route |
| Logo | 2 images per route, all loaded (`naturalWidth` 1254) after scroll. The footer image is `loading=lazy`. |
| Graph / scroll visualization | Scenes on `/` and `/crm-transformation/` change state on scroll, on both viewports. Other routes have none by design. |
| "Get AI Here" | Every instance links to `/contact/`. Clicking it lands on `/contact/` on both viewports. |
| Contact | `mailto:` link present on `/contact/` |
| Canonicals | All 5 point to `https://www.quantumaipartners.com/<route>` |
| Indexing | No `meta robots`, no `X-Robots-Tag`. `robots.txt` allows `/` and names the sitemap. The sitemap lists the 5 routes. |
| Console errors / failed responses | First run 0 / 0. Re-run: one desktop console 404 and 0 failed page responses. The 404 is the browser's automatic `/favicon.ico` request; the site has no favicon (defect 8). |
| Official hostname, HTTPS and apex→www redirect, observed on the public internet | **NOT RUN.** DNS is not cut over. This container's egress resolves every host through a proxy, so the Vercel edge cannot be reached under the official hostname before cutover. |

## 5. Rollback coordinates

| Layer | How to roll back |
|---|---|
| Vercel content | Promote or alias `dpl_FzX5HkdvNXLFYKN8qdXmX8zX7dJJ` (the Concept D deployment before the SEO patch), or `dpl_Dcg1p6L6mobh2d1zKTqb8VGBdLMG` (the baseline preview) |
| Vercel domains | Remove `www.quantumaipartners.com` and `quantumaipartners.com` from the project. No traffic flows to them until DNS changes. |
| DNS | `receipts/dns-before.tsv` is the public snapshot. Because the records are proxied, it shows Cloudflare edge IPs, not the origin. **Before cutover, export the zone in Cloudflare (DNS → Export) or record the original www/apex record targets.** Restoring them is the rollback. |

## 6. Known Concept D defects (not launch-blocking, not changed)

These are the seven open defects in `docs/campaigns/campaign-10-handoff.md` §4 (PR #399), unchanged and live:

1. At 320 px, the hero CTA sits under the dock.
2. The logo's black square shows on light heroes and in the footer.
3. The inner-route first viewports look alike.
4. Each route repeats the same ending block.
5. Graph edges cross some labels.
6. There are three typefaces, an arc line through the RevOps invite, and a translucent mobile menu.
7. There are 10 interface strings that are not from the baseline and lack sign-off.

Found during this launch:

8. There is no favicon: `/favicon.ico` returns 404 and no page declares `rel="icon"`. It is cosmetic and not launch-blocking.

## Follow-up

Apply §3 DNS (operator in Cloudflare, or issue a token with `Zone:DNS:Edit` on `quantumaipartners.com`). Then re-run `receipts/anonymous-access.mjs` against `https://www.quantumaipartners.com` and check `http://`, apex and `www` redirects and TLS.
