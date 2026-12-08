# M5-LOG: logger output to stderr under the test runner

Brief-SHA256: a7cec64473cf4f49780d7eff5ca90a0097e328210c00b0491814bce7281fbc2e

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`. Decision: `DECISIONS.yaml` D-23 (Logger).

The fix is #444, merged as 9e3225e. This record and `tests/unit/logger-test-runner-stderr.test.ts` follow it (CTO ANSWER M5-A8). They could not be added to #444 itself, because the publication footprint check (ADR-0052) refuses new paths on an open PR.

## Defect

Before #444, `src/core/logger.ts` built the pino root with a `pino-pretty` transport whenever `NODE_ENV !== "production"`. The transport runs in a worker thread and writes directly to its destination fd, which defaults to fd 1.

Under `node --test` with default process isolation, fd 1 of each test child is the runner's protocol stream: the v8-serialized frames the parent decodes. The worker's writes bypass the runner's capture of `process.stdout`, so they interleave with protocol frames. When a write lands inside a frame, the parent fails with "Unable to deserialize cloned data" and the runner's stream is corrupted. This was seen intermittently in `make test-fast` on `tests/unit/c11-enforcement-lifecycle.test.ts`.

## Root-cause witness

The interleave depends on timing and could not be forced deterministically. `tests/unit/logger-test-runner-stderr.test.ts` therefore asserts the fd the defect depends on. It runs a real `node --test` on a fixture test that logs through `createModuleLogger`, in two modes:

- **Default isolation.** A custom reporter records the runner's `test:stdout` events (bytes the child wrote to fd 1) separately from its `test:stderr` events (fd 2). A TAP report cannot tell them apart, because the runner relays both as `#` lines. The logger's output must arrive only as `test:stderr`.
- **In-process isolation** (`--experimental-test-isolation=none` on Node 22, `--test-isolation=none` on 23+). The logger shares the runner's process. Its output must be on that process's stderr and absent from its stdout.

It also makes three assertions on `loggerOptions()`:

- Under the runner, the transport is `pino-pretty` with `destination: 2`.
- With `NODE_ENV=production`, the options are exactly `{ level, transport: undefined }`, as before #444. This holds even when a runner marker is present.
- Outside production and outside the runner, the transport options are exactly the pre-#444 `{ colorize: true }`.

`tests/unit/logger-test-runner-stream.test.ts`, merged with #444, checks the same invariant by setting `NODE_TEST_CONTEXT` on a plain `node -e` run. On a logger that lacks the fix, it fails at module link, because the `prettyDestination` import does not resolve, rather than for the stated reason. That is why this test reads `loggerOptions` through a namespace import: its stdout witnesses still run against an unfixed logger.

## Observed before the fix

The test was run against `src/core/logger.ts` at main 096265e9, before #444. All 5 subtests fail:

- Subtests 1 and 2 fail for the stated reason.
- Subtests 3 to 5 fail because `loggerOptions` does not exist there.

Subtest 1 output, with ANSI colour codes removed and other fields elided:

```
not ok 1 - under the node test runner the logger never writes to the child's fd 1
  error: |-
    logger output reached the test child's stdout (fd 1):
    [21:00:39.286] INFO (9456): m5-logger-marker-9442-1796763639103
        module: "m5-logger-witness"
```

Subtest 2 output (elided):

```
not ok 2 - in-process test runner: logger output on stderr, none on stdout
  error: |-
    logger output reached stdout under the in-process test runner:
    TAP version 13
    # Subtest: logs through the module logger
    ok 1 - logs through the module logger
```

The pretty line follows inside that TAP stream.

## Fix (#444, merged as 9e3225e)

`src/core/logger.ts`:

- `prettyDestination(env, execArgv)` returns 2 when `NODE_TEST_CONTEXT` is set or `execArgv` contains `--test`, and 1 otherwise. The runner sets `NODE_TEST_CONTEXT` in each test child; `--test` in `execArgv` covers in-process runs.
- `loggerOptions(env, execArgv)` is the root configuration, and the root logger is `pino(loggerOptions())`.
- Under the runner, the pretty transport gets `destination: 2`.
- Production configuration is byte-identical. Non-production runs outside the runner keep `{ colorize: true }` on stdout.

## Passing on main

The test was run on main 3c31cb8, which contains 9e3225e, with `L9_MEMORY_MODE=disabled node --import tsx --test --test-timeout=240000 tests/unit/logger-test-runner-stderr.test.ts`:

```
ok 1 - under the node test runner the logger never writes to the child's fd 1
ok 2 - in-process test runner: logger output on stderr, none on stdout
ok 3 - under the node test runner the pretty transport is bound to fd 2
ok 4 - with NODE_ENV=production the logger configuration is unchanged
ok 5 - outside production and outside the test runner the transport is unchanged
# tests 5
# pass 5
# fail 0
```

## Wiring

One line is appended at the end of the Repo.mk `repo-test-fast` recipe.
