# QAP Upstream Repair Pack (operator input, 2026-12-04)

These are the operator's files, copied byte-for-byte from `QAP-upstream-repair-pack.zip` (sha256 `c397bce2658950fe903c517a3ffb68d26dffb62a37322e4adb28581b61bbf480`). Per-file digests are in `SHA256SUMS`. This copy makes them reachable by every Campaign 10 lane. Nothing here is applied product code.

| File | What it is |
|---|---|
| `HANDOFF.md` | Findings F-001 to F-012, the owner of each, and the remaining repairs |
| `fresh-build-acceptance.md` | Acceptance requirements for the fresh QAP build |
| `domain-spec.yaml` | Fresh QAP V2 client input; must pass the integrated native validator |
| `alignment-assessment.json` | Machine-readable findings |
| `01-website-bot-route-faq.patch` | Candidate route-local FAQ serialization. Base: Website-Bot #401 `ab9e491`; it also applies to `77743ec` (`git apply --check --unidiff-zero`) |
| `verify-faq-patch.mjs`, `isolated-faq-test.log` | **Not committed; digest only.** The pack's isolated proof (8 passing cases), not a native repository test. The script executes code extracted from the patch dynamically, which SonarCloud rightly flags as a vulnerability (S1523), and the repository ignores `*.log`. Both are preserved byte-exact in the operator's zip, and their sha256 values remain in `SHA256SUMS`. Native tests in the FAQ lane replace them as evidence. |
