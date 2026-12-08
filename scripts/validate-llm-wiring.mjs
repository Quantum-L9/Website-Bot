// L9_META: layer=validation, role=llm_wiring_guard, status=active, version=2.2.0
//
// Regression guard for the Website-Bot LLM provider boundary (ADR-0020):
//   - every text/reasoning/vision call crosses src/services/llm.ts to DeepSeek, directly;
//   - no LLM-Router, OpenRouter or Perplexity dispatch remains under src/;
//   - image generation stays isolated in the Gemini adapter;
//   - the adapter is never a local stub that ships canned copy;
//   - models are configuration: no source file outside the profile config names a
//     DeepSeek model id, and changing a profile's model in config changes the model sent.
// Static checks prove the source shape; the behavioral probe proves where a real call goes
// (a capturing transport — no network, no spend).
//   - model output never reaches the site tree as code: a module that calls an LLM never
//     touches the site tree, so model output enters a site only as semantic input to the
//     compiler (Campaign 11 L7 E8; I01, I02).
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** A call to one of the text adapter's generation methods (src/services/llm.ts). */
export const LLM_METHOD_CALL =
  /\.(generateContent|designReasoning|generateSchema|validateLayout|strategize)\s*\(/;
/** The site tree the realizer writes (BuildContext.outputDir). */
export const SITE_TREE_REFERENCE = /\b(?:ctx|context)\.outputDir\b/;
/** A write call whose target names site source (pages, components, layouts, styles, public) or a site code extension. */
export const SITE_CODE_WRITE =
  /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|copyFileSync|copyFile|cpSync|cp)\s*\([^;\n]*(?:\b(?:src\/(?:pages|components|layouts|styles)|public)\/|\.(?:astro|css|scss|tsx|jsx|vue|svelte)\b)/;

/**
 * E8: no direct site-code generation path. A source file that calls an LLM must
 * not reach the site tree nor write site source; model output enters a site only
 * as validated semantic input to the compiler.
 *
 * @param {Array<{ rel: string, text: string }>} files
 * @returns {string[]}
 */
export function llmSiteTreeFindings(files) {
  const findings = [];
  for (const { rel, text } of files) {
    if (!LLM_METHOD_CALL.test(text)) continue;
    if (SITE_TREE_REFERENCE.test(text))
      findings.push(
        `${rel}: calls an LLM and reaches the site tree (ctx.outputDir); model output must enter only as semantic input (E8)`,
      );
    if (SITE_CODE_WRITE.test(text))
      findings.push(
        `${rel}: calls an LLM and writes site source; model output must never be written as site code (E8)`,
      );
  }
  return findings;
}

async function runCli() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));

  // Support both the applied-repository layout (repo root) and the overlay-pack
  // layout (Website-Bot/ subtree), mirroring the other L9 validators.
  const candidates = [resolve(scriptDir, ".."), resolve(scriptDir, "../Website-Bot")];
  const repoRoot = candidates.find((root) => existsSync(resolve(root, "src/services/llm.ts")));
  if (!repoRoot) {
    throw new Error("validate-llm-wiring: src/services/llm.ts not found in any known layout");
  }

  const ADAPTER_REL = "src/services/llm.ts";
  const IMAGE_ADAPTER_REL = "src/services/images/GeminiImageGenerator.ts";
  const PROFILES_REL = "src/services/llm-profiles.json";
  const IMAGE_PORT_REL = "src/services/images/ImageGenerationPort.ts";
  const IMAGE_CONFIG_REL = "src/services/images/image-providers.json";
  // Narrow, temporary exemption: this stage still names the default image model for its
  // cache key. Its fix is the WB-5b stage edit (campaign 8, by CTO directive); remove the
  // entry in that change. Nothing else may name an image model id.
  const IMAGE_MODEL_LITERAL_PENDING = new Set(["src/stages/ImageGenerationStage.ts"]);
  const GUARD_REL = "scripts/validate-llm-wiring.mjs";
  const DEEPSEEK_HOST = "api.deepseek.com";
  const RETIRED = [
    { pattern: /@quantum-l9\/llm-router/, label: "@quantum-l9/llm-router import" },
    { pattern: /openrouter\.ai|OPENROUTER_API_KEY/, label: "OpenRouter dispatch" },
    { pattern: /perplexity\.ai|PERPLEXITY_API_KEY/, label: "Perplexity dispatch" },
  ];
  const violations = [];

  /** Hostnames of every absolute http(s) URL literal in a source text (exact-host comparison). */
  function urlHosts(text) {
    const hosts = new Set();
    for (const match of text.matchAll(/https?:\/\/[^\s'"`)<>\\]+/g)) {
      try {
        hosts.add(new URL(match[0]).hostname);
      } catch {
        /* not a parseable URL literal */
      }
    }
    return hosts;
  }

  function sourceFiles(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
      else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(path);
    }
    return out;
  }

  // 1. Static: no retired provider path and no second DeepSeek egress anywhere under src/.
  for (const file of sourceFiles(resolve(repoRoot, "src"))) {
    const rel = relative(repoRoot, file).replaceAll("\\", "/");
    const text = readFileSync(file, "utf8");
    for (const { pattern, label } of RETIRED) {
      if (pattern.test(text)) violations.push(`${rel}: ${label} (retired by ADR-0020)`);
    }
    if (rel !== ADAPTER_REL && urlHosts(text).has(DEEPSEEK_HOST)) {
      violations.push(`${rel}: DeepSeek egress outside ${ADAPTER_REL}`);
    }
    if (/from ['"][^'"]*llm-stub[^'"]*['"]/.test(text)) {
      violations.push(`${rel}: imports a stub module (llm-stub)`);
    }
  }

  // 1b. Static: model ids are configuration. No source file under src/ or scripts/ names a
  //     DeepSeek model id as a literal; the ids live only in the profile config.
  const profiles = JSON.parse(readFileSync(resolve(repoRoot, PROFILES_REL), "utf8"));
  const configuredModels = new Set([
    ...Object.keys(profiles.pricing ?? {}),
    profiles.defaults?.model,
    profiles.defaults?.vision_model,
  ]);
  configuredModels.delete(undefined);
  const MODEL_LITERAL = /["'`](deepseek-[A-Za-z0-9._-]+)["'`]/g;
  for (const dir of ["src", "scripts"]) {
    for (const file of sourceFiles(resolve(repoRoot, dir))) {
      const rel = relative(repoRoot, file).replaceAll("\\", "/");
      if (rel === GUARD_REL) continue;
      const text = readFileSync(file, "utf8");
      const named = new Set([...text.matchAll(MODEL_LITERAL)].map((m) => m[1]));
      for (const id of configuredModels)
        if (text.includes(`"${id}"`) || text.includes(`'${id}'`)) named.add(id);
      for (const id of named)
        violations.push(`${rel}: names model id ${id}; models are configuration (${PROFILES_REL})`);
    }
  }

  // 1c. Static: image model ids are configuration too (image-providers.json).
  const IMAGE_MODEL_LITERAL = /["'`](gemini-[A-Za-z0-9._-]+)["'`]/g;
  for (const dir of ["src", "scripts"]) {
    for (const file of sourceFiles(resolve(repoRoot, dir))) {
      const rel = relative(repoRoot, file).replaceAll("\\", "/");
      if (rel === GUARD_REL || IMAGE_MODEL_LITERAL_PENDING.has(rel)) continue;
      for (const m of readFileSync(file, "utf8").matchAll(IMAGE_MODEL_LITERAL))
        violations.push(
          `${rel}: names image model id ${m[1]}; models are configuration (${IMAGE_CONFIG_REL})`,
        );
    }
  }

  // 2. Static: no stub module may exist in the services directory.
  for (const name of readdirSync(resolve(repoRoot, "src/services"))) {
    if (/^llm-stub\.(ts|js|mjs)$/.test(name))
      violations.push(`stub module present: src/services/${name}`);
  }

  // 3. Static: image generation stays on Gemini and never crosses the text adapter.
  for (const rel of [IMAGE_ADAPTER_REL, IMAGE_PORT_REL]) {
    const imageSource = readFileSync(resolve(repoRoot, rel), "utf8");
    if (/from ['"][^'"]*services\/llm(\.js)?['"]|from ['"]\.\.\/llm(\.js)?['"]/.test(imageSource)) {
      violations.push(`${rel}: image generation must not use the text LLM adapter`);
    }
  }
  if (
    /GEMINI_API_KEY|generativelanguage|from ['"][^'"]*images\//.test(
      readFileSync(resolve(repoRoot, ADAPTER_REL), "utf8"),
    )
  ) {
    violations.push(`${ADAPTER_REL}: the text adapter must not reach the Gemini image provider`);
  }

  // 4. Behavioral: a real adapter call goes to DeepSeek with only DEEPSEEK_API_KEY, and the
  //    retired credentials alone never produce a dispatch.
  process.env.L9_MEMORY_MODE ??= "disabled";
  const { register } = await import("tsx/esm/api");
  register();
  const { createWebsiteFactoryLLM } = await import(
    pathToFileURL(resolve(repoRoot, ADAPTER_REL)).href
  );
  const calls = [];
  const transport = async (url, init) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        id: "probe",
        model: profiles.defaults.model,
        choices: [{ finish_reason: "stop", message: { content: "probe-ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const probe = createWebsiteFactoryLLM("llm-wiring-probe", {
    env: { DEEPSEEK_API_KEY: "probe-key" },
    transport,
  });
  const content = await probe.generateContent("probe");
  const host = calls[0] ? new URL(calls[0].url).host : "none";
  if (calls.length !== 1 || host !== DEEPSEEK_HOST || content !== "probe-ok") {
    violations.push(
      `behavioral probe: expected one call to ${DEEPSEEK_HOST}, saw ${calls.length} to ${host}`,
    );
  }
  const retiredOnly = createWebsiteFactoryLLM("llm-wiring-probe", {
    env: { OPENROUTER_API_KEY: "x", PERPLEXITY_API_KEY: "y" },
    transport,
  });
  const before = calls.length;
  let refused = false;
  try {
    await retiredOnly.generateContent("probe");
  } catch {
    refused = true;
  }
  if (!refused || calls.length !== before) {
    violations.push("behavioral probe: retired credentials alone must fail before any dispatch");
  }

  // 5. Behavioral: a profile's model is configuration. An LLM_PROFILES_FILE overlay that
  //    changes one profile's model changes the model sent, with no code change, and one
  //    call is still exactly one request.
  const overlayDir = mkdtempSync(join(tmpdir(), "llm-wiring-"));
  const overlayPath = join(overlayDir, "profiles.json");
  const otherModel = [...Object.keys(profiles.pricing)].find(
    (id) => id !== profiles.defaults.model,
  );
  writeFileSync(
    overlayPath,
    JSON.stringify({ profiles: { content_generation: { model: otherModel } } }),
  );
  const overlaid = createWebsiteFactoryLLM("llm-wiring-probe", {
    env: { DEEPSEEK_API_KEY: "probe-key", LLM_PROFILES_FILE: overlayPath },
    transport,
  });
  const beforeOverlay = calls.length;
  await overlaid.generateContent("probe");
  const sentModel = calls[beforeOverlay]
    ? JSON.parse(String(calls[beforeOverlay].init.body)).model
    : undefined;
  if (!otherModel || calls.length !== beforeOverlay + 1 || sentModel !== otherModel) {
    violations.push(
      `behavioral probe: profile overlay must send ${otherModel} in exactly one request, saw ${calls.length - beforeOverlay} sending ${sentModel}`,
    );
  }

  // 6. Static: model output never reaches the site tree as code (E8).
  for (const dir of ["src", "scripts"]) {
    const files = sourceFiles(resolve(repoRoot, dir))
      .map((file) => ({
        rel: relative(repoRoot, file).replaceAll("\\", "/"),
        text: readFileSync(file, "utf8"),
      }))
      .filter(({ rel }) => rel !== GUARD_REL);
    violations.push(...llmSiteTreeFindings(files));
  }

  if (violations.length) {
    throw new Error(`LLM wiring regression detected:\n- ${violations.join("\n- ")}`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        adapter: ADAPTER_REL,
        text_reasoning_provider: "deepseek",
        endpoint_host: host,
        image_provider_adapter: IMAGE_ADAPTER_REL,
        retired_paths_present: false,
        stub_present: false,
        model_config: PROFILES_REL,
        profile_override_probe: sentModel,
      },
      null,
      2,
    ),
  );
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  await runCli();
}
