// L9_META: layer=service, role=bot_secret_catalog, status=active, version=1.0.0
//
// The one catalog of Website-Bot's own secrets (campaign 8 RC7, lane WB-5a). It answers
// "is this environment name one of the bot's credentials?" for the two places that must
// never let one escape: the client-site environment push (provisioning) and evidence
// redaction. Names only; this module never reads or holds a value.

/**
 * Exact names of credentials the bot itself holds. Retired providers' keys are matched
 * by prefix and by the *_API_KEY fragment below, not named here: the LLM wiring guard
 * refuses their exact names anywhere under src/ (ADR-0020).
 */
export const BOT_SECRET_NAMES: ReadonlySet<string> = new Set([
  "DEEPSEEK_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "VERCEL_TOKEN",
  "SEO_BOT_API_KEY",
  "SEO_BOT_SITE_GITHUB_TOKEN",
  "GITHUB_TOKEN",
  "GITHUB_SITE_TOKEN",
  "GITHUB_PROVISION_TOKEN",
  "GH_TOKEN",
  "L9_MEMORY_TOKEN",
  "DATAFORSEO_LOGIN",
  "DATAFORSEO_PASSWORD",
  "DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PASSWORD",
  "INNGEST_SIGNING_KEY",
  "INNGEST_EVENT_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "POSTHOG_PERSONAL_API_KEY",
  "CRM_CLIENT_SECRET",
]);

/**
 * Name prefixes that belong to the bot's own planes (vault bootstrap, source control,
 * hosting, providers, sibling bot, memory). Any name under them is treated as a bot
 * secret even when it is not in the exact list.
 */
export const BOT_SECRET_PREFIXES: readonly string[] = [
  "INFISICAL_",
  "GITHUB_",
  "GH_",
  "VERCEL_",
  "DEEPSEEK_",
  "GEMINI_",
  "GOOGLE_",
  "SEO_BOT_",
  "L9_MEMORY_",
  "LLM_",
  "OPENROUTER_",
  "PERPLEXITY_",
  "ANTHROPIC_",
  "OPENAI_",
  "DATAFORSEO_",
  "INNGEST_",
  "POSTGRES_",
  "AWS_",
];

/** Name fragments that mark a credential whatever its prefix. */
const CREDENTIAL_FRAGMENT =
  /(^|_)(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|API_KEY|APIKEY|ACCESS_KEY|SIGNING_KEY|CREDENTIALS?)(_|$)/;

/** True when the name is, or looks like, one of the bot's own credentials. */
export function isBotSecretName(name: string): boolean {
  const upper = name.trim().toUpperCase();
  if (BOT_SECRET_NAMES.has(upper)) return true;
  if (BOT_SECRET_PREFIXES.some((prefix) => upper.startsWith(prefix))) return true;
  return CREDENTIAL_FRAGMENT.test(upper);
}

/**
 * True when the name is a credential itself (an exact catalogued secret or a credential
 * fragment such as _TOKEN or _API_KEY), as opposed to bot-plane configuration such as
 * VERCEL_PROJECT_ID. Value redaction uses this narrower test so ordinary identifiers in
 * evidence are not erased; push refusal keeps the broad isBotSecretName.
 */
export function isCredentialName(name: string): boolean {
  const upper = name.trim().toUpperCase();
  return BOT_SECRET_NAMES.has(upper) || CREDENTIAL_FRAGMENT.test(upper);
}

/** Names present in `env` that are bot secrets (for value-based checks). Never values. */
export function presentBotSecretNames(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env)
    .filter((name) => isBotSecretName(name) && (env[name]?.trim() ?? "") !== "")
    .sort((left, right) => left.localeCompare(right));
}
