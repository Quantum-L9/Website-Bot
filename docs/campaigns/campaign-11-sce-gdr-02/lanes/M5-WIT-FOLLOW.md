# M5-WIT-FOLLOW: close G01 in the witnesses and drop the logger-flake interim

Brief-SHA256: 9057f9d11cd3388bd69e67517e48f9bf741da82f6dd30c23378837bed26843c7

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`. This lane follows M5-WIT (#452). It is sequenced after #452 merged (decision M5D-1).

## Changes

1. **G01 witness is RUN.** #451 made every refusal of `src/realization/rollback.ts` a typed `RollbackRefusedError`. In [`tests/unit/c11-m5-rollback-witness.test.ts`](../../../../tests/unit/c11-m5-rollback-witness.test.ts), the test `M5 rollback negative (tampered evidence, typed)` is no longer `todo`.
   - For each tampered evidence file it asserts `RollbackRefusedError` (a `BuildError`) with code `LEGACY_REALIZATION_REFUSED`.
   - It also asserts the `refusalCode` #451 assigns to that file: assembly, build, realization or receipt tampered.
   - No other witness changes status.
2. **`LOG_LEVEL=warn` interim removed.** #444 moved pino-pretty output to stderr under the test runner, so the M5-WIT line of `Repo.mk`'s `repo-test-fast` recipe no longer sets `LOG_LEVEL`.
3. **M5-WIT spec updated.** In [`M5-WIT-parity-rollback.md`](M5-WIT-parity-rollback.md):
   - The G01 row of the gap register reads "Closed by #451".
   - The witness table marks the typed-refusal test RUN.
   - The `LOG_LEVEL` note is replaced by its removal record.

## 10-run result (without `LOG_LEVEL`)

Command, run 10 times consecutively from a clean shell with `LOG_LEVEL` unset:

```bash
L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=600000 tests/unit/c11-m5-rollback-witness.test.ts tests/unit/c11-m5-parity-witness.test.ts
```

| Runs  | Exit | tests | pass | fail | cancelled | todo | `Unable to deserialize cloned data` |
| ----- | ---- | ----- | ---- | ---- | --------- | ---- | ----------------------------------- |
| 10/10 | 0    | 39    | 26   | 0    | 0         | 13   | 0 occurrences                       |

The same result held in every run. The 13 `todo` witnesses are the open gaps G02 to G10, G-02 and G-04, unchanged from main. G01 no longer appears among them.

## Non-goals

- No other witness changes.
- No `src/**` change.
- The `LOG_LEVEL=warn` on the M5-G01 line of `Repo.mk` is outside this lane's write paths (only the M5-WIT line is), so it is left as is.
