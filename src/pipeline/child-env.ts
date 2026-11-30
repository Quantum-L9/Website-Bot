// L9_META: layer=pipeline, role=child_process_environment, status=active, version=1.0.0
//
// Campaign 8 WB-5b (RC7): a stage that spawns a child process (npm, astro,
// playwright) passes an explicit, allow-listed environment, never the full
// `process.env`. The factory process holds hydrated secrets (LLM, SEO-Bot,
// Vercel, GitHub, Infisical); the generated client site's build tooling must
// receive none of them.

/**
 * The only variables a child process inherits from the factory process.
 * Anything not named here is dropped, whatever its value.
 *
 * Grouped by why the child needs it:
 * - process basics: where binaries, home, temp space, locale and time zone are;
 * - network path: the outbound proxy and the CA bundle it requires;
 * - Windows process basics (absent elsewhere);
 * - npm cache and registry location (never an npm auth setting);
 * - the generated site's own switches (`astro_template/scripts`): `STRICT_*`
 *   and the `GIT_BIN` override `resolveSystemCommand` reads;
 * - Playwright's browser location, for the site's browser checks.
 */
export const CHILD_PROCESS_ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TERM",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "SystemRoot",
  "ComSpec",
  "PATHEXT",
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "npm_config_cache",
  "npm_config_registry",
  "STRICT_BUILD",
  "STRICT_VALIDATION",
  "GIT_BIN",
  "PLAYWRIGHT_BROWSERS_PATH",
] as const;

export type ChildProcessEnvName = (typeof CHILD_PROCESS_ENV_ALLOWLIST)[number];

/**
 * The environment for a child process: the allow-listed variables present in
 * `source`, then `fixed`, the values the caller sets deliberately (for example
 * `CI=true`). `fixed` names a value outright, so it is never read from `source`.
 */
export function childProcessEnv(
  fixed: Readonly<Record<string, string>> = {},
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of CHILD_PROCESS_ENV_ALLOWLIST) {
    const value = source[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...fixed };
}
