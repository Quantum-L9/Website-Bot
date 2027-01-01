# SUITE-HALVES: the nightly suite runs once, in two halves

Campaign: L9-CONSUMPTION-12-31

Builder lane. Repository `Quantum-L9/Website-Bot`. Assignments S6-M237, S6-M259 and S6-M267.

## Problem

Gate 5 and the validation executor each ran the whole local suite every night: 279 files, 620 to 895 seconds each. The
goal is no job above 600 seconds on two nights in a row.

## Change

- On the schedule `ci.yml` Gate 5 runs half 1 directly and `build-and-validate.yml` runs half 2 through the executor.
  Both block. Every test stays, and no time limit changes.
- On demand, and in any call without `SITE_TEST_HALF`, both run the whole suite.
- A file's half follows from a SHA-256 hash of its own path. The two workflows start 44 minutes apart, each on the main
  of that moment. A split by position in the list would move every later file when one is added in between, so files
  could miss both halves while both jobs are green (finding F591-1).
- The executor's report names the half in the name of the check.

## Acceptance

1. The two halves together are every file on disk, none missing and none twice.
2. A file stays in its half when another file is added.
3. Neither half has fewer than 40 percent of the files. Chance alone stays inside that in 999 of 1,000 cases, and a half
   with 60 percent of the files still keeps its job under 600 seconds at the average time per file.
4. Two scheduled runs in a row with no job above 600 seconds. Measured after the merge.

## Not changed

- A file that is renamed between the two starts can change its half and so miss that night, or run twice. A file that is
  added between them and belongs to half 1 runs for the first time the next night.
- The limit counts files, not seconds. Slow files can gather in one half without the guard noticing; the job times show
  it.
- When the Ubuntu package server is slow, the browser install takes about 150 to 175 seconds instead of 17. Build and
  Validate can then pass 600 seconds.
