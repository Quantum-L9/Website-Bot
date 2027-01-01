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

- The lock is written under a name of its own and then linked into place, so it always names its writer. Where the file
  system has no hard links, the lock is created first and filled second, as before.
- The lock carries the host name after the process id. A lock with this process's own id, which this process does not
  hold, is broken when the host name is this one. A killed run in a restarted container can have had the same id, and its
  lock was never broken before. With another host name, or none, it is respected as before.
- A file that a killed writer left beside the lock is removed at a later start, once it is 30 seconds old. A writer that
  was only paused that long and finds its file gone tries once more.

An older version reads only the process id from the lock and treats it as before.

The waiting time, the 30 seconds and the rule for a live writer are unchanged.

## Acceptance

1. A writer killed the moment its lock appears does not stop the next write. Fails before, passes after.
2. Two writes that start together in one process both reach the index.
3. A lock held by another live process is still respected, and so is one with this process's id and another host name.
   One write reaches the index without hard links.
4. The replay tests that kill and resume a run pass.

## Not changed

- A lock whose process id now belongs to another live process, as can happen in a container with few processes, is still
  respected, so a resume there stops.
- A container that is created anew has another host name. If its build gets the process id of the killed run, the lock is
  respected and has to be removed by hand, as before.
- Two containers that share an evidence folder do not see each other's processes. A lock with an id that is not alive in
  this container is broken, even if its writer still runs in the other one.
- Containers that share an evidence folder, a host name and a process id can still break each other's lock.
- Two resumes that find the same dead lock at the same moment could both remove it.
- Without hard links a writer can still be killed between creating and filling the lock. A resume then waits out the 30
  seconds, as before.
