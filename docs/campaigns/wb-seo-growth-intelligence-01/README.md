<!-- L9_META: layer=documentation, role=campaign_receipt, status=active, version=1.0.0 -->
# WB-SEO-GROWTH-INTELLIGENCE-01 (Website-Bot)

A finding from Google Search or from visitor behaviour now goes all the way: proposed by SEO-Bot,
accepted by a person, imported and released here, and judged by SEO-Bot. The rules and every
finding's disposition are in SEO-Bot, under the same path and in its ADR-0028. This page holds the
Website-Bot half.

**Grade: implemented and qualified on fixtures. Not operational, no outcome proven.** No provider
was called, no site was built for a client, and no production setting was read or changed.

## Launch gate
The five predecessor campaigns were merged in this repository when work here started; the last was
#545. Baseline: `cc5876186cc905cf4ae6415a7362007bbf9af70e`. The plan was read at
`04298376bcf4090f194fc639cbc83e8bc09dc046`.

## Slices
| Slice | Content |
|---|---|
| W1 | Cases 21 to 23 of `npm run e2e:improvement-loop`; the preflight says when a production site's visits may be read by nobody |
| W2 | Separate pull request, with one in SEO-Bot: where a call to action leads, and which form was sent |

## Findings this repository answers
| ID | Disposition | What was done |
|---|---|---|
| PH-01 | W2 | A call to action carries only its label. No new event and no visitor data is needed to say where it leads |
| PH-03 | Partly blocked | A production build with a key and no `PUBLIC_POSTHOG_PROJECT_ID` gets a warning. That the key belongs to that project needs a live read of PostHog and is not checked |
| PH-04 | Reporting limit | A form in another site's frame stays unseen. SEO-Bot's report says so |

## What was run
| Check | Result |
|---|---|
| `npm run e2e:improvement-loop`, this branch with SEO-Bot `claude-code-web/jolly-hamilton-f8kszt-s5` at `a3693d66`, a real Postgres and the pinned compiler | 25 of 25, none skipped. Search and engagement rows are fixtures; the clock is moved to close the windows |
| The same command against an SEO-Bot without that work | Not run. Cases 21 to 23 need it, and CI does not run this command |

| Case | What it proves |
|---|---|
| 21 | A page seen in Google and not clicked: one proposal from two runs, nothing importable before acceptance, a release with a new title, no verdict while Google's last days are missing, one verdict afterwards |
| 22 | Visits from Google that end without an action: another client sees nothing, the compiled page carries the new next step, and the verdict is read from that page's own visits |
| 23 | A proposal turned down cannot be imported and is not made again while its finding is fresh |

## To turn it on
Nothing here needs a switch. SEO-Bot's record lists the operator's steps. For each production site,
set the repository variable `PUBLIC_POSTHOG_PROJECT_ID` to the number of the project its key belongs to.
