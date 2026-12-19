/**
 * Secure command execution utilities
 * Prefer direct process spawning; shell only with explicit opt-in + allowlist.
 *
 * Website-Bot#53: Sonar flags `sh -c` as a security hotspot. We keep a narrow
 * shell path for validation specs that need pipes/redirects/chaining, but:
 * - callers must set `allowShell: true`
 * - every shell segment's executable must be allowlisted
 * - dangerous denylist patterns still throw
 */

import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * Fixed, non-writable system directories trusted to resolve executables from.
 * Spawning by bare name (e.g. 'git', 'sh') lets the OS search the ambient PATH,
 * which may include attacker-writable directories (CWE-426/427). Resolving
 * against this fixed allowlist first avoids relying on that ambient PATH.
 */
const TRUSTED_BIN_DIRS = [
  "/usr/bin",
  "/bin",
  "/usr/local/bin",
  "/usr/sbin",
  "/sbin",
  "/opt/homebrew/bin",
];

/** Executables permitted when `allowShell: true` (Website-Bot#53). */
const SHELL_ALLOWED_EXECUTABLES = new Set([
  "echo",
  "printf",
  "ls",
  "cat",
  "grep",
  "egrep",
  "fgrep",
  "wc",
  "pwd",
  "test",
  "[",
  "true",
  "false",
  "sleep",
  "mkdir",
  "cp",
  "mv",
  "find",
  "head",
  "tail",
  "sort",
  "uniq",
  "basename",
  "dirname",
  "xargs",
  "tr",
  "cut",
  "awk",
  "sed",
  "tee",
  "diff",
  "which",
  "env",
  "cd",
  "npm",
  "npx",
  "node",
  "pnpm",
  "yarn",
  "git",
  "tsc",
  "vitest",
  "python",
  "python3",
  "pip",
  "pip3",
]);

/** Shell keywords / builtins that are not filesystem executables. */
const SHELL_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "while",
  "until",
  "do",
  "done",
  "case",
  "esac",
  "in",
  "!",
  "{",
  "}",
]);

/**
 * Resolve an executable to an absolute path within a trusted, unwriteable
 * system directory. Falls back to the bare name (previous behavior) only
 * when the executable cannot be found in any trusted directory.
 */
export function resolveTrustedExecutable(name: string): string {
  for (const dir of TRUSTED_BIN_DIRS) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return name;
}

export interface CommandResult {
  /**
   * The process exit status, or null when the process ended without one
   * (killed by a signal, including a timeout kill). 127 is reserved for a
   * process that could not be spawned at all (e.g. ENOENT).
   */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  duration: number;
  /** Signal that terminated the process, or null when it exited normally. */
  terminationSignal: string | null;
  /** True when the process was killed because it outlived its timeout. */
  timedOut: boolean;
  /**
   * True when the runner killed the process because its captured output
   * exceeded the output bound (spawn error ENOBUFS). The process did not fail
   * and did not time out; the captured output is truncated.
   */
  outputLimitExceeded: boolean;
}

/**
 * Bound on captured stdout or stderr, each. Node's spawnSync default is 1 MiB,
 * and it kills the child with SIGTERM when either stream passes it; the local
 * site-factory suite prints more than that.
 */
export const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

export interface ExecutionOptions {
  cwd?: string;
  timeout?: number;
  /** Bound on captured stdout or stderr, each. Default DEFAULT_MAX_OUTPUT_BYTES. */
  maxOutputBytes?: number;
  encoding?: BufferEncoding;
  /**
   * Explicit opt-in for shell features (pipes, redirects, chaining).
   * Default false: shell-feature commands throw instead of spawning `sh -c`.
   */
  allowShell?: boolean;
}

/**
 * Safely execute a command with direct process spawning.
 * Shell path requires `allowShell: true` + allowlisted executables.
 */
export function executeCommandSecurely(
  command: string,
  options: ExecutionOptions = {},
): CommandResult {
  const startTime = Date.now();

  if (requiresShellExecution(command)) {
    if (!options.allowShell) {
      throw new Error(`Command requires shell features but allowShell was not set: ${command}`);
    }
    const sanitizedCommand = sanitizeShellCommand(command);
    assertShellAllowlist(sanitizedCommand);
    return executeWithShell(sanitizedCommand, options, startTime);
  }

  const { executable, args } = parseCommand(command);
  return executeDirectly(executable, args, options, startTime);
}

/**
 * Check if a command requires shell features
 */
function requiresShellExecution(command: string): boolean {
  const shellFeatures = [
    "|", // Pipes
    ">", // Redirection
    ">>", // Append redirection
    "<", // Input redirection
    "&&", // Command chaining (AND)
    "||", // Command chaining (OR)
    ";", // Command separator
    "`", // Command substitution
    "$(", // Command substitution
    "*", // Globbing
    "?", // Globbing
    "[", // Globbing / test — also matches `[ -d` test form
    "~", // Home directory expansion
    "$", // Environment variable expansion
  ];

  return shellFeatures.some((feature) => command.includes(feature));
}

/**
 * Sanitize shell command to prevent injection while preserving functionality
 */
function sanitizeShellCommand(command: string): string {
  const sanitized = command;

  // Command-substitution patterns use a lookahead + single unbounded class so
  // no two overlapping quantifiers can backtrack against each other (S8786);
  // the lookahead only checks for the dangerous word, the body then consumes
  // the whole substitution exactly once.
  const dangerousPatterns = [
    /[;&|]{1,2}\s*rm\s/gi,
    /[;&|]{1,2}\s*dd\s/gi,
    /[;&|]{1,2}\s*curl\s/gi,
    /[;&|]{1,2}\s*wget\s/gi,
    /[;&|]{1,2}\s*nc\s/gi,
    /[;&|]{1,2}\s*bash\s/gi,
    /[;&|]{1,2}\s*sh\s/gi,
    /\$\((?=[^)]*rm)[^)]*\)/gi,
    /\$\((?=[^)]*dd)[^)]*\)/gi,
    /\$\((?=[^)]*curl)[^)]*\)/gi,
    /`(?=[^`]*rm)[^`]*`/gi,
    /`(?=[^`]*dd)[^`]*`/gi,
    /`(?=[^`]*curl)[^`]*`/gi,
  ];

  for (const pattern of dangerousPatterns) {
    if (pattern.test(sanitized)) {
      throw new Error(`Potentially dangerous command pattern detected: ${command}`);
    }
  }

  return sanitized;
}

/**
 * Strip a maximal run of leading `NAME=value ` env assignments. One
 * assignment per iteration keeps every pass linear (S8786): the old
 * `(?:...=\S+\s+)+` nested quantifier is replaced by an equivalent
 * repeated single-step strip.
 */
function stripLeadingEnvAssignments(segment: string): string {
  let rest = segment;
  for (;;) {
    const next = rest.replace(/^[A-Za-z_]\w*=\S+\s+/, "");
    if (next === rest) break;
    rest = next;
  }
  return rest;
}

/**
 * Strip a leading redirect prefix (`>`, `>> file`, `< file` …). The `<>`
 * run is bounded because shell redirect prefixes are 1–2 characters;
 * beyond 64 there is no valid redirect spelling to preserve (S8786).
 */
function stripLeadingRedirect(segment: string): string {
  return segment.replace(/^[<>]{1,64}\s*\S+\s*/, "");
}

/**
 * Fail closed unless every shell segment starts with an allowlisted executable.
 */
export function assertShellAllowlist(command: string): void {
  const segments = command.split(/(?:&&|\|\||[;|])/);
  for (const segment of segments) {
    let trimmed = segment.trim();
    if (!trimmed) continue;
    // Strip leading redirects / env assignments for first-token detection
    trimmed = stripLeadingEnvAssignments(trimmed);
    trimmed = stripLeadingRedirect(trimmed);
    const rawFirst = trimmed.split(/\s+/)[0] ?? "";
    const first = rawFirst.replace(/^[()]+/, "");
    if (!first || SHELL_KEYWORDS.has(first)) continue;
    const base = basename(first);
    if (!SHELL_ALLOWED_EXECUTABLES.has(base)) {
      throw new Error(`Shell executable not allowlisted: ${base}`);
    }
  }
}

/**
 * Parse a simple command into executable and arguments
 */
function parseCommand(command: string): { executable: string; args: string[] } {
  const parts = command.trim().split(/\s+/);

  if (parts.length === 0) {
    throw new Error("Empty command");
  }

  const executable = parts[0];
  const args = parts.slice(1);

  return { executable, args };
}

function spawnSyncOptions(options: ExecutionOptions) {
  return {
    cwd: options.cwd,
    encoding: (options.encoding || "utf8") as BufferEncoding,
    stdio: ["inherit", "pipe", "pipe"] as Array<"inherit" | "pipe">,
    timeout: options.timeout,
    maxBuffer: options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
  };
}

function spawnErrorCode(error: Error | undefined): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/**
 * Map a spawnSync result to a CommandResult without inventing an exit status.
 * A timeout kill (error code ETIMEDOUT), an output-bound kill (ENOBUFS) or any
 * other signal termination has no exit status, so exitCode is null and the
 * signal is recorded. Only a process that never started (spawn error such as
 * ENOENT) reports 127.
 */
export function toCommandResult(
  result: SpawnSyncReturns<string>,
  startTime: number,
): CommandResult {
  const duration = Date.now() - startTime;
  const timedOut = spawnErrorCode(result.error) === "ETIMEDOUT";
  const outputLimitExceeded = spawnErrorCode(result.error) === "ENOBUFS";
  const terminationSignal = result.signal ?? null;
  let exitCode: number | null = null;
  if (result.status !== null) exitCode = result.status;
  else if (result.error && !timedOut && terminationSignal === null) exitCode = 127;
  return {
    exitCode,
    stdout: result.stdout || "",
    stderr: result.stderr || (result.error ? result.error.message : ""),
    duration,
    terminationSignal,
    timedOut,
    outputLimitExceeded,
  };
}

/**
 * Execute command directly without shell
 */
function executeDirectly(
  executable: string,
  args: string[],
  options: ExecutionOptions,
  startTime: number,
): CommandResult {
  const resolved = resolveTrustedExecutable(executable);
  return toCommandResult(spawnSync(resolved, args, spawnSyncOptions(options)), startTime);
}

/**
 * Execute command with shell (opt-in only; allowlisted executables).
 */
function executeWithShell(
  command: string,
  options: ExecutionOptions,
  startTime: number,
): CommandResult {
  // Trusted absolute sh path; command already sanitized + allowlisted.
  return toCommandResult(
    spawnSync(resolveTrustedExecutable("sh"), ["-c", command], spawnSyncOptions(options)),
    startTime,
  );
}

type AdapterDebugLogger = {
  debug: (obj: Record<string, unknown>, msg: string) => void;
};

/**
 * Adapter-facing shell-capable execution (opt-in allowShell + allowlist).
 * Shared by WebsiteBot / SeoBot / CLI adapters to avoid call-site duplication.
 */
export function executeAdapterCommand(
  command: string,
  workingDir: string,
  timeoutMs = 300_000,
  logger?: AdapterDebugLogger,
  label = "adapter",
  maxOutputBytes?: number,
): CommandResult {
  logger?.debug({ command, workingDir }, `Executing ${label} command`);
  const result = executeCommandSecurely(command, {
    cwd: workingDir,
    encoding: "utf8",
    timeout: timeoutMs,
    allowShell: true,
    maxOutputBytes,
  });
  logger?.debug(
    {
      command,
      exitCode: result.exitCode,
      duration: result.duration,
      stdoutLength: result.stdout.length,
      stderrLength: result.stderr.length,
    },
    `${label} command execution completed`,
  );
  return result;
}
