// L9_META: layer=core, role=logger, status=active, version=2.1.0
import pino from "pino";

/**
 * Where the pretty transport writes. Under `node --test` (NODE_TEST_CONTEXT is set in each test
 * child) stdout carries the runner's own serialized result stream, and the pino-pretty worker
 * thread writes to its fd directly, outside that stream, so a log line can land inside a
 * serialized frame and the runner fails the file with "Unable to deserialize cloned data".
 * Test logs therefore go to stderr; everywhere else stdout is unchanged.
 */
export function prettyDestination(env: NodeJS.ProcessEnv = process.env): 1 | 2 {
  return env.NODE_TEST_CONTEXT ? 2 : 1;
}

const root = pino({
  level: process.env.LOG_LEVEL ?? "info",
  transport:
    process.env.NODE_ENV !== "production"
      ? {
          target: "pino-pretty",
          options: { colorize: true, destination: prettyDestination() },
        }
      : undefined,
});

export function createModuleLogger(module: string) {
  return root.child({ module });
}
