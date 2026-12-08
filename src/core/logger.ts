// L9_META: layer=core, role=logger, status=active, version=2.1.0
import pino, { type LoggerOptions } from "pino";

/**
 * Where the pretty transport writes. Under `node --test` (NODE_TEST_CONTEXT is set in each test
 * child; `--test` is in execArgv for an in-process run) stdout carries the runner's own serialized
 * result stream, and the pino-pretty worker thread writes to its fd directly, outside that stream,
 * so a log line can land inside a serialized frame and the runner fails the file with "Unable to
 * deserialize cloned data". Test logs therefore go to stderr; everywhere else stdout is unchanged.
 * Campaign 11 DECISIONS.yaml D-23.
 */
export function prettyDestination(
  env: NodeJS.ProcessEnv = process.env,
  execArgv: readonly string[] = [],
): 1 | 2 {
  return env.NODE_TEST_CONTEXT || execArgv.includes("--test") ? 2 : 1;
}

/**
 * The root logger's pino options. Production is `{ level, transport: undefined }`, as before;
 * outside production and outside the test runner the pretty transport options are unchanged.
 */
export function loggerOptions(
  env: NodeJS.ProcessEnv = process.env,
  execArgv: readonly string[] = process.execArgv,
): LoggerOptions {
  return {
    level: env.LOG_LEVEL ?? "info",
    transport:
      env.NODE_ENV !== "production"
        ? {
            target: "pino-pretty",
            options:
              prettyDestination(env, execArgv) === 2
                ? { colorize: true, destination: 2 }
                : { colorize: true },
          }
        : undefined,
  };
}

const root = pino(loggerOptions());

export function createModuleLogger(module: string) {
  return root.child({ module });
}
