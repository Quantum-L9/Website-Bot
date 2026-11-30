# deepseek recordings

The QAP first-party redesign path makes one kind of Website-Bot DeepSeek call: pre-deploy visual QA of the local build, which #359 added (ADR-0021 section 4). It is answered by `visual-qa-zz-local-build-pass.json`.

That file is **authored, not recorded from a model**. Replay makes no live vision call, so the verdict is written by hand, following the precedent of `../faults/visual-qa-unevidenced-veto.deepseek.json`. It is a well-formed `pass` with no defects and a `passes` entry per criterion, so visual QA's parse and judge-report path runs on every screenshot. It says nothing about how the site looks. Its name sorts after the fault file, so case (f), which copies the veto in here, is answered with the veto.

The replay preload reads only `*.json` here. Any other call is unmatched and fails the replay.
