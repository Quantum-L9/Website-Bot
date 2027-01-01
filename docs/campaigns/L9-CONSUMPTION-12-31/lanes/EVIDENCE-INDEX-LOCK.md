# EVIDENCE-INDEX-LOCK: a killed run must not block its own resume

Campaign: L9-CONSUMPTION-12-31

Builder lane. Repository `Quantum-L9/Website-Bot`. Assignment S6-M204.

## Failure

E2E Replay run 53113695338 on main (42b51aba) failed in "a REDESIGN run killed after site-build resumes to a receipt in
the same output directory": `evidence index is locked by another writer`.

## Cause

`FileEvidenceStore.withIndexLock` created `.evidence-index.lock` first and wrote its process id into it second. A run
killed between the two leaves an empty lock. A resume cannot tell that from a writer that is about to write its id, so it
waits 5 seconds and stops. An empty lock counts as abandoned only after 30 seconds.

Killing a writing process 400 times at random moments left one empty lock. 3.2.0 did not change this code.

## Change

- The lock is written under a name of its own and then linked into place, so it always names its writer.
- A lock with this process's own id, which this process does not hold, is broken. A killed run in a container can have had
  the same id, and its lock was never broken before.

The waiting time, the 30 seconds and the rule for a live writer are unchanged.

## Acceptance

1. A writer killed the moment its lock appears does not stop the next write. Fails before, passes after.
2. Two writes that start together in one process both reach the index.
3. A lock held by another live process is still respected.
4. The replay tests that kill and resume a run pass.

## Not changed

- A lock whose process id now belongs to another live process, as can happen in a container with few processes, is still
  respected, so a resume there stops.
- Two resumes that find the same dead lock at the same moment could both remove it.
- The evidence folder must allow hard links.
