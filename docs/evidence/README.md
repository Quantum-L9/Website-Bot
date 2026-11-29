# Build-run evidence

Every build run saves its outcome here. A build run is any execution of the site pipeline or of a build-intelligence leg beyond a unit test: a replay, a local-proof, a publish-proof or end-to-end run, a fault-injection run, and any live provider run.

## Layout

```
docs/evidence/<campaign>/<YYYYMMDD>-<run-id>/
  outcome.md        required
  receipts/         optional, sanitized copies of the run's receipts
```

`<campaign>` is the campaign document's short name, for example `campaign-8`. `<run-id>` is the pipeline build ID, or a short descriptive ID for a run that has none.

## `outcome.md` fields

| Field | Content |
|---|---|
| Run | run ID, date and time (UTC), who ran it (agent lane or CTO) |
| Purpose | the lane and acceptance item the run is evidence for |
| Revisions | commit SHA of each repository involved |
| Mode and input | execution mode, spec path, recorded or live providers |
| Result | completed or failed; the furthest stage reached |
| Failure | exact error code and message, stage, route and attempt, when it failed |
| Measurements | stage durations, provider call counts, tokens, spend, retries and repairs used |
| Gates | each gate that ran and its verdict; any waiver and its reason |
| Judge reports | for every LLM judge that ran: the path of its report under `receipts/`, with findings, locations, reasons and uncertainty (see the campaign document's judge-report section); a bare verdict is not a judge report |
| Follow-up | the finding or lane the result feeds, if any |

## Rules

- Failed runs are recorded exactly as successful ones are. A failed run is evidence.
- No secret, credential, token or key, in any form. No raw model output. No client-confidential copy beyond what the committed spec already holds.
- Record what happened. Do not edit a record after the fact to change its result; add a new record for a new run.
- Receipts copied here are sanitized copies. The run's working evidence under `build/` stays untracked.
