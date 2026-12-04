# Campaign 10: QAP domain cutover (2026-12-04)

**Result: COMPLETED.** Concept D is publicly served at https://www.quantumaipartners.com, and the apex redirects to it. This record closes the DNS blocker in `../20261204-production-launch/outcome.md` §3.

| Field | Content |
|---|---|
| Run | `20261204-domain-cutover`, 2026-12-04 17:30–18:25 UTC. The operator edited DNS in the Cloudflare dashboard; the CTO session verified the result and issued the certificate. |
| Purpose | Make the production deployment reachable on the official domain over valid HTTPS |
| Production deployment | `dpl_BWY5huMYFEmE2YFoBQvW6py3MgFd` (unchanged) |

## DNS changes (zone `quantumaipartners.com`, Cloudflare)

| Record | Before | After |
|---|---|---|
| `quantumaipartners.com` A | `52.6.250.82`, proxied | `216.198.79.1`, DNS only |
| `quantumaipartners.com` A | `157.180.73.53`, proxied | `64.29.17.1`, DNS only |
| `www` CNAME | `brand.ludicrous.cloud`, proxied | `e76d4127c336a2b4.vercel-dns-017.com`, DNS only |

The "Before" column is the rollback. A full zone export was taken after the change and is kept off-repo.

All other records are unchanged. A post-change check found the 5 Google MX records, SPF, DMARC (`p=reject`) and the `google._domainkey` DKIM record intact, along with the Mailgun records and the C1 host records.

The two apex records had pointed at two different origins, AWS and Hetzner. That is the likely cause of the redirect loop recorded in the launch outcome.

## Proxy and certificate

- The records were first saved proxied (orange cloud). While proxied, `http://www` answered 200 with no HTTPS redirect, and Cloudflare's crawler-management layer intermittently served a different `robots.txt`. Switching all three to DNS only fixed both. Vercel then reported both hostnames `misconfigured: false`.
- HTTPS still failed afterwards (`ERR_CONNECTION_CLOSED` in a fresh browser), because no Vercel certificate had been issued. The certificate was issued through the Vercel API:
  - id `cert_xXvUhfBOPXl3Lxv32kSd0YHh`;
  - common names `quantumaipartners.com` and `www.quantumaipartners.com`;
  - auto-renew on.

## Verification (after the certificate)

| Check | Result |
|---|---|
| `https://www.quantumaipartners.com/` | 200, `server: Vercel` |
| `https://quantumaipartners.com/` | 308 to `https://www.quantumaipartners.com/` |
| `http://www.quantumaipartners.com/` | 308 to `https://www.quantumaipartners.com/` |
| `http://quantumaipartners.com/revops/` | 308 to `https://quantumaipartners.com/revops/`, then 308 to www |
| Anonymous browser test (`../20261204-production-launch/receipts/anonymous-access.mjs` method; output `receipts/anonymous-access-official.json`) | 10/10 route loads (5 routes, desktop and mobile) return 200 on the official origin, each with 1 h1 and a self-referencing canonical, and no login wall. The scroll scene changes on `/` and `/crm-transformation/`. Navigation is 8/8, the CTAs land on `/contact/`, and there are 0 console errors and 0 failed responses. |
| Certificate chain as seen by a public client | NOT RUN from this container: its egress proxy re-signs TLS. The operator's browser confirmation is pending. |

## Access granted to agents

The `L9` Cloudflare API token in Infisical (`cursor-governance`, `prod`, `CLOUDFLARE_API_TOKEN`) now carries a zone policy for `quantumaipartners.com` with DNS Edit and Zone Read. Read access was verified by listing all 27 records. Write access is granted but not yet exercised.

The token also carries a broad account policy. Narrowing it is recommended and is the operator's decision.

## Open

- Concept D has no Organization or WebSite JSON-LD, so it fails the Campaign 10 discoverability gate (Website-Bot PR #401). It must be added before the next republish.
- The seven design defects in the launch outcome §6, and the missing favicon, are unchanged.
