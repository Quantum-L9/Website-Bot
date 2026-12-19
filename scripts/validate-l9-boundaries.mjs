// L9_META: layer=validation, role=boundary_validator, status=active, version=1.4.0
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const packRoot = resolve(scriptDir, "../..");

// .l9 and .l9-worktrees are git-ignored governance state (memory receipts,
// externally managed lock worktrees of OTHER repos) that can appear in a
// working copy at any time; they are not repository source and must not
// affect boundary classification of this repo's code.
const DEFAULT_SKIP_DIR_NAMES = [
  "node_modules",
  ".git",
  "build",
  "dist",
  ".astro",
  ".l9",
  ".l9-worktrees",
];

/**
 * Structural containment: candidate must be root or a strict descendant.
 * Rejects naïve prefix false-positives (e.g. /repo/foo2 under /repo/foo).
 */
export function isInsideRoot(root, candidate) {
  const rootResolved = resolve(root);
  const candidateResolved = resolve(candidate);
  const rel = relative(rootResolved, candidateResolved);
  if (rel === "") return true;
  return !rel.startsWith("..") && !isAbsolute(rel);
}

/** readdir that tolerates ENOENT (dangling links/missing dirs return undefined). */
function readdirTolerant(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
      return undefined;
    throw error;
  }
}

/** lstat that tolerates ENOENT (missing roots return undefined). */
function lstatTolerant(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
      return undefined;
    throw error;
  }
}

/**
 * Walk scan roots without following symlinks (including symlink roots).
 * Dangling symlinks are skipped (no unhandled ENOENT).
 *
 * @param {string[]} roots
 * @param {{ onFile?: (absolutePath: string) => void, skipDirNames?: string[] }} [options]
 * @returns {{ skipped_symlinks: number, skipped_symlink_roots: number }}
 */
export function walkRoots(roots, options = {}) {
  const onFile = options.onFile ?? (() => {});
  const skipDirNames = options.skipDirNames ?? DEFAULT_SKIP_DIR_NAMES;
  const stats = { skipped_symlinks: 0, skipped_symlink_roots: 0 };

  function walk(dir, root) {
    const entries = readdirTolerant(dir);
    if (!entries) return;

    for (const dirent of entries) {
      if (skipDirNames.includes(dirent.name)) continue;
      const p = resolve(dir, dirent.name);
      if (!isInsideRoot(root, p)) continue;

      // Do not follow symlinks (files or directories); dangling links must not throw.
      if (dirent.isSymbolicLink()) {
        stats.skipped_symlinks += 1;
        continue;
      }

      if (dirent.isDirectory()) {
        walk(p, root);
      } else if (dirent.isFile() && /\.(ts|js|mjs|md|ya?ml|json)$/.test(dirent.name)) {
        onFile(p);
      }
    }
  }

  for (const root of roots) {
    const st = lstatTolerant(root);
    if (!st) continue;
    // Symlink supplied as a root must not bypass no-follow.
    if (st.isSymbolicLink()) {
      stats.skipped_symlink_roots += 1;
      continue;
    }
    if (!st.isDirectory()) continue;
    walk(root, root);
  }

  return stats;
}

/**
 * Layout detection: applied-repository layout keeps BOUNDARY_CLASSIFICATION.yaml at the
 * repository root; the paired overlay pack keeps it one level above the Website-Bot subtree.
 */
function resolveClassificationLocations() {
  if (existsSync(resolve(repoRoot, "BOUNDARY_CLASSIFICATION.yaml"))) {
    return {
      contextRoot: repoRoot,
      classificationPath: resolve(repoRoot, "BOUNDARY_CLASSIFICATION.yaml"),
    };
  }
  if (existsSync(resolve(packRoot, "BOUNDARY_CLASSIFICATION.yaml"))) {
    return {
      contextRoot: packRoot,
      classificationPath: resolve(packRoot, "BOUNDARY_CLASSIFICATION.yaml"),
    };
  }
  throw new Error("BOUNDARY_CLASSIFICATION.yaml not found at repository root or pack root");
}

function loadAndValidateClassification(classificationPath) {
  const classificationText = readFileSync(classificationPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  const classification = JSON.parse(classificationText);
  for (const [name, system] of Object.entries(classification.systems ?? {})) {
    if (system.classification !== "platform_application" || system.runtime_node !== false) {
      throw new Error(`${name} boundary classification is not locked`);
    }
  }
  const boundary = classification.boundaries?.website_bot_to_seo_bot;
  if (
    boundary?.protocol !== "l9.website-factory.handoff/3.0" ||
    boundary.gate_required !== false ||
    boundary.transport_packet_required !== false
  ) {
    throw new Error("website_bot_to_seo_bot exception is incomplete");
  }
  return boundary;
}

/**
 * In pack layout, scan both overlay subtrees; in applied-repository layout, scan the
 * repository source itself. Missing roots are skipped rather than fatal so the same
 * validator runs in Website-Bot and SEO-Bot checkouts.
 */
function resolveScanRoots(contextRoot) {
  const candidateRoots =
    contextRoot === packRoot
      ? [resolve(packRoot, "Website-Bot"), resolve(packRoot, "SEO-Bot")]
      : [repoRoot];
  const roots = candidateRoots.filter((root) => {
    try {
      const st = lstatSync(root);
      return st.isDirectory() || st.isSymbolicLink();
    } catch {
      return false;
    }
  });
  if (roots.length === 0) throw new Error("no scan roots found for boundary validation");
  return roots;
}

function createFileInspector(contextRoot, violations) {
  const validatorRelPaths = new Set([
    "Website-Bot/scripts/validate-l9-boundaries.mjs",
    "scripts/validate-l9-boundaries.mjs",
  ]);
  const allowedPlatformApiPaths = new Set([
    "Website-Bot/src/stages/HandoffEmitterStage.ts",
    "src/stages/HandoffEmitterStage.ts",
    // Machine-to-machine intelligence seam (ADR-0004 / WEBSITE_INTELLIGENCE_LOCK):
    // the improve pipeline is the sanctioned consumer of SEO-Bot's build-time API.
    "Website-Bot/src/stages/CompetitiveIntelligenceStage.ts",
    "src/stages/CompetitiveIntelligenceStage.ts",
    // Campaign 7: the redesign content authority chain (SEOContentBlueprint →
    // PageContentContract → StructuredContentPackage) consumes the same seam.
    "Website-Bot/src/stages/RedesignContentAuthorityStage.ts",
    "src/stages/RedesignContentAuthorityStage.ts",
    // The readiness proof for that seam: it runs before the first paid
    // build-intelligence call and owns the SEO_BOT_* credential preconditions.
    "Website-Bot/src/stages/SeoBuildIntelligencePreflightStage.ts",
    "src/stages/SeoBuildIntelligencePreflightStage.ts",
    "Website-Bot/src/intelligence/SeoBuildIntelligenceHttpClient.ts",
    "src/intelligence/SeoBuildIntelligenceHttpClient.ts",
  ]);

  return function inspectFile(p) {
    const text = readFileSync(p, "utf8");
    const rel = relative(contextRoot, p).replaceAll("\\", "/");
    if (!validatorRelPaths.has(rel) && /PacketEnvelope/.test(text))
      violations.push(`${rel}: PacketEnvelope`);
    const inProducerSource = rel.startsWith("Website-Bot/src/") || rel.startsWith("src/");
    if (
      /SEO_BOT_URL|\/api\/clients\/register/.test(text) &&
      inProducerSource &&
      !allowedPlatformApiPaths.has(rel)
    ) {
      violations.push(`${rel}: unauthorized direct platform API egress`);
    }
    if (inProducerSource && /llm-stub/.test(text)) {
      violations.push(
        `${rel}: forbidden llm-stub reference (production LLM must use src/services/llm.ts)`,
      );
    }
  };
}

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

/**
 * LLM provider boundary guards (ADR-0020): the production generation path is the direct
 * DeepSeek adapter in src/services/llm.ts — never the retired router and never a local stub.
 */
function checkLlmRouterGuards(producerRoot, violations) {
  if (!existsSync(producerRoot)) return;
  if (existsSync(resolve(producerRoot, "src/services/llm-stub.ts"))) {
    violations.push("src/services/llm-stub.ts: production LLM stub must not exist");
  }
  const llmServicePath = resolve(producerRoot, "src/services/llm.ts");
  if (existsSync(llmServicePath)) {
    const adapter = readFileSync(llmServicePath, "utf8");
    if (/@quantum-l9\/llm-router/.test(adapter)) {
      violations.push("src/services/llm.ts: must not import the retired @quantum-l9/llm-router");
    }
    if (!/DEEPSEEK_API_KEY/.test(adapter) || !urlHosts(adapter).has("api.deepseek.com")) {
      violations.push("src/services/llm.ts: must dispatch directly to DeepSeek (DEEPSEEK_API_KEY)");
    }
  }
}

/* ------------------------------------------------------------------ */
/* Compiler-only realization guards (ADR-0024; Campaign 11 L7, E3-E13)  */
/* ------------------------------------------------------------------ */
//
// The L9 Semantic Compiler is Website-Bot's exclusive website realization
// machinery (docs/campaigns/campaign-11-sce-gdr-02/COMPILER_NATIVE_INVARIANTS.md).
// These guards are static: each function is pure over a repository root (or a
// value) and returns finding strings, so tests drive them against fixtures and
// the CLI runs them against this repository. Obligation map:
// docs/campaigns/campaign-11-sce-gdr-02/enforcement/obligations.yaml.

const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

/** Code-point order: findings and identities never depend on the host locale. */
function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sha256File(path) {
  return `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
}

/** Regular files under dir (no symlinks, default skip list), as sorted root-relative paths. */
export function listFiles(dir, filter = () => true) {
  const out = [];
  const walk = (current) => {
    const entries = readdirTolerant(current);
    if (!entries) return;
    for (const entry of entries) {
      if (DEFAULT_SKIP_DIR_NAMES.includes(entry.name) || entry.isSymbolicLink()) continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const rel = relative(dir, path).replaceAll("\\", "/");
        if (filter(rel)) out.push(rel);
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort(compareText);
}

function readYamlFile(path) {
  return parseYaml(readFileSync(path, "utf8"));
}

/* --- E4: executable fragments disguised as semantic or configuration values --- */

function decodeHtmlEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(
      /&(lt|gt|quot|apos|amp|colon|lpar|rpar|sol|bsol|equals|lbrace|rbrace|dollar);/gi,
      (_, name) =>
        ({
          lt: "<",
          gt: ">",
          quot: '"',
          apos: "'",
          amp: "&",
          colon: ":",
          lpar: "(",
          rpar: ")",
          sol: "/",
          bsol: "\\",
          equals: "=",
          lbrace: "{",
          rbrace: "}",
          dollar: "$",
        })[name.toLowerCase()],
    );
}

function decodeEscapes(text) {
  return text
    .replace(/\\u\{([0-9a-f]+)\}/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (match, hex) =>
      hex.length >= 2 ? String.fromCodePoint(Number.parseInt(hex, 16)) : match,
    );
}

function decodePercent(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text.replace(/%([0-9a-f]{2})/gi, (_, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
  }
}

/** Every decoding of a value an attacker could rely on, up to three nested layers. */
export function decodedVariants(text) {
  const seen = new Set([text]);
  let frontier = [text];
  for (let round = 0; round < 3; round += 1) {
    const next = [];
    for (const value of frontier)
      for (const decoded of [decodeHtmlEntities(value), decodeEscapes(value), decodePercent(value)])
        if (!seen.has(decoded)) {
          seen.add(decoded);
          next.push(decoded);
        }
    frontier = next;
  }
  return [...seen];
}

/** Template delimiters of the common engines, and the l9 heredoc marker. */
const TEMPLATE_DELIMITER = /\{\{|\}\}|\$\{|<%|%>|\{%|%\}|<<\s*l9:/;
/** A `{identifier` followed by member access, a call, a close, an index, `?` or `||`. */
const TEMPLATE_EXPRESSION = /\{\s*[A-Za-z_$][\w$]*\s*(?:[.(}[?]|\|\|)/;
/** Either form; two patterns so each stays within the regex complexity budget (S5843). */
const TEMPLATE_SYNTAX = {
  test: (text) => TEMPLATE_DELIMITER.test(text) || TEMPLATE_EXPRESSION.test(text),
};

/**
 * Executable or implementation-fragment classes a semantic value must never carry
 * (I02). Each class names an attack family from the L7 E4 list.
 */
export const EXECUTABLE_FRAGMENT_CLASSES = [
  { id: "markup", pattern: /<[\s/!?]*[a-z][a-z0-9-]*[\s/>]|<\s*!--/i },
  { id: "script", pattern: /<[\s/]*script\b/i },
  { id: "style_attribute", pattern: /\bstyle\s*=/i },
  { id: "event_handler", pattern: /\bon[a-z]{3,}\s*=/i },
  { id: "script_url", pattern: /(?:java|vb|live)script:/i, squash: true },
  { id: "data_url", pattern: /\bdata:[a-z]+\/[a-z0-9.+-]+/i, squash: true },
  {
    id: "css_expression",
    pattern: /\bexpression\s*\(|\burl\s*\(|@import\b|\bbehavior\s*:|-moz-binding/i,
  },
  { id: "template_syntax", pattern: TEMPLATE_SYNTAX },
];

/**
 * SEO metadata patterns (fields named `*_pattern`) use title-case `{Token Name}`
 * placeholders as their declared pattern language, e.g. "{Primary Keyword} | Brand".
 * Only that exact token form is pattern syntax there; every executable form
 * (`{x.y}`, `{f(`, `${`, `{{`, markup) still fails in those fields too.
 */
export const PATTERN_TOKEN = /\{[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*\}/g;

/** The text without whitespace or control characters, so "java\tscript:" reads as one scheme. */
function squashControl(text) {
  let out = "";
  for (const ch of text) if ((ch.codePointAt(0) ?? 0) > 0x20 && !/\s/.test(ch)) out += ch;
  return out;
}

/** The fragment classes found in one string, after every decoding. */
export function fragmentClassesIn(text, options = {}) {
  const found = new Set();
  for (const decoded of decodedVariants(text)) {
    const variant = options.patternField ? decoded.replace(PATTERN_TOKEN, "") : decoded;
    const squashed = squashControl(variant);
    for (const fragment of EXECUTABLE_FRAGMENT_CLASSES)
      if (fragment.pattern.test(fragment.squash ? squashed : variant)) found.add(fragment.id);
  }
  return [...found].sort(compareText);
}

/**
 * Walk any parsed value (spec, compile request, profile, binding parameters,
 * environment-provided settings) and report each string leaf or key that
 * carries an executable fragment, at any depth of nested objects and arrays.
 */
export function executableFragmentFindings(value, where = "$") {
  const findings = [];
  const visit = (node, path) => {
    if (typeof node === "string") {
      const classes = fragmentClassesIn(node, { patternField: path.endsWith("_pattern") });
      if (classes.length) findings.push(`${path}: executable fragment (${classes.join(", ")})`);
    } else if (Array.isArray(node)) {
      for (const [index, item] of node.entries()) visit(item, `${path}[${index}]`);
    } else if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        const keyClasses = fragmentClassesIn(key);
        if (keyClasses.length)
          findings.push(`${path}: executable fragment in key (${keyClasses.join(", ")})`);
        visit(child, `${path}.${key}`);
      }
    }
  };
  visit(value, where);
  return findings;
}

/** E4 over the repository's semantic channel: specs, compile requests, profiles. */
export function semanticChannelFindings(root) {
  const semanticRoot = resolve(root, "semantic");
  const findings = [];
  for (const rel of listFiles(semanticRoot, (path) => /\.(ya?ml|json)$/.test(path))) {
    const path = join(semanticRoot, rel);
    const value = rel.endsWith(".json")
      ? JSON.parse(readFileSync(path, "utf8"))
      : readYamlFile(path);
    for (const finding of executableFragmentFindings(value, `semantic/${rel}`))
      findings.push(finding);
  }
  return findings;
}

/* --- E5: a bespoke site disguised as a template or an opaque asset --- */

const ACHROMATIC_EXTREMES = new Set(["#ffffff", "#000000"]);

/** Identity literals of every client the repository authors semantics for. */
export function clientIdentities(root) {
  // One identity per client: a client may carry several envelopes (its DomainSpec
  // and each presentation spec), and every one contributes to the same identity.
  const byClient = new Map();
  const semanticRoot = resolve(root, "semantic");
  for (const rel of listFiles(semanticRoot, (path) => /\.semantic-spec\.ya?ml$/.test(path))) {
    const body = readYamlFile(join(semanticRoot, rel))?.body ?? {};
    const client = typeof body.client_id === "string" ? body.client_id : `semantic/${rel}`;
    const entry = byClient.get(client) ?? { specs: [], literals: new Set() };
    byClient.set(client, entry);
    entry.specs.push(`semantic/${rel}`);
    const literals = entry.literals;
    const add = (value, min = 4) => {
      if (typeof value === "string" && value.trim().length >= min)
        literals.add(value.trim().toLowerCase());
    };
    add(body.business_name);
    add(body.client_id);
    if (typeof body.client_id === "string") add(body.client_id.replaceAll("_", "."));
    const seo = body.seo_contract ?? {};
    for (const url of [seo.site_url, seo.canonical_url]) {
      if (typeof url !== "string") continue;
      try {
        const host = new URL(url).hostname.toLowerCase();
        add(host);
        add(host.replace(/^www\./, ""));
      } catch {
        /* not a URL */
      }
    }
    const visit = (node) => {
      if (typeof node === "string") {
        // Pure white and black identify no client: any palette may name them, and a
        // template defaulting to them is E14's concern (C11-L7-F06), not identity reuse.
        if (
          /^#[0-9a-f]{6}$/i.test(node.trim()) &&
          !ACHROMATIC_EXTREMES.has(node.trim().toLowerCase())
        )
          literals.add(node.trim().toLowerCase());
        if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(node.trim())) add(node);
        // Client copy: a sentence-length literal that only this client's semantics carry.
        if (node.trim().split(/\s+/).length >= 6 && node.trim().length >= 32) add(node);
      } else if (Array.isArray(node)) {
        for (const item of node) visit(item);
      } else if (node && typeof node === "object") {
        for (const item of Object.values(node)) visit(item);
      }
    };
    visit(body);
  }
  return [...byClient]
    .sort(([a], [b]) => compareText(a, b))
    .map(([client, entry]) => ({
      client,
      spec: entry.specs.join(", "),
      specs: entry.specs,
      literals: [...entry.literals].sort(compareText),
    }));
}

const CLIENT_CONDITIONAL =
  /\b(client_?id|clientId|business_?name|businessName|site_?url|siteUrl|domain|hostname)\b\s*(?:===|!==|==|!=)\s*["'`]|["'`][^"'`\n]{3,}["'`]\s*(?:===|!==|==|!=)\s*[\w.]*\b(client_?id|clientId|business_?name|businessName|site_?url|siteUrl|domain|hostname)\b/;

/** E5 over templates: client literals, client copy, palettes, domains, one-client branches. */
export function templateIdentityFindings(templateRoot, identities) {
  const findings = [];
  for (const rel of listFiles(templateRoot)) {
    const text = readFileSync(join(templateRoot, rel), "utf8");
    const lower = text.toLowerCase();
    for (const identity of identities)
      for (const literal of identity.literals)
        if (lower.includes(literal))
          findings.push(
            `${rel}: client literal "${literal}" from ${identity.spec} in a reusable template`,
          );
    if (CLIENT_CONDITIONAL.test(text))
      findings.push(`${rel}: one-client conditional branch in a reusable template`);
  }
  return findings;
}

const PAGE_OR_BUNDLE = /\.(html?|astro|jsx?|tsx?|mjs|cjs|css|scss|vue|svelte|mdx|wasm)$/i;

/** E5 over compile requests: an opaque asset must be a media file, never a page or bundle. */
export function opaqueAssetFindings(root) {
  const findings = [];
  const semanticRoot = resolve(root, "semantic");
  for (const rel of listFiles(semanticRoot, (path) => /\.compile-request\.ya?ml$/.test(path))) {
    const request = readYamlFile(join(semanticRoot, rel)) ?? {};
    for (const output of request.outputs ?? []) {
      if (!output?.asset) continue;
      const assetPath = String(output.asset.path ?? "");
      if (PAGE_OR_BUNDLE.test(assetPath) || PAGE_OR_BUNDLE.test(String(output.path ?? "")))
        findings.push(
          `semantic/${rel}: output ${output.id} passes a page or bundle as an opaque asset (${assetPath})`,
        );
      const file = resolve(root, assetPath);
      if (assetPath && existsSync(file)) {
        const head = readFileSync(file).subarray(0, 512).toString("utf8");
        if (/<\s*(!doctype|html|script|head|body|svg[^>]*>[\s\S]*<script)/i.test(head))
          findings.push(
            `semantic/${rel}: output ${output.id} asset ${assetPath} carries markup or script`,
          );
      }
    }
  }
  return findings;
}

/* --- E3 / E7: realized source is derived, and its provenance binds the bytes --- */

function findCompileRequest(root, outputRoot) {
  const semanticRoot = resolve(root, "semantic");
  for (const rel of listFiles(semanticRoot, (path) => /\.compile-request\.ya?ml$/.test(path))) {
    const request = readYamlFile(join(semanticRoot, rel));
    if (request?.output_root === outputRoot) return { rel: `semantic/${rel}`, request };
  }
  return undefined;
}

/**
 * Every committed realized tree must equal what its compile-result records, and
 * every input that result binds must still be the bytes it was realized from.
 * `expectedProducer` is the qualified compiler identity ({compiler, version}).
 */
export function realizedIntegrityFindings(root, expectedProducer) {
  const findings = [];
  const realizedRoot = resolve(root, "realized");
  // A realized tree with no compile-result has no realization evidence at all.
  for (const run of readdirTolerant(realizedRoot) ?? []) {
    if (!run.isDirectory()) continue;
    for (const tree of readdirTolerant(join(realizedRoot, run.name)) ?? []) {
      if (!tree.isDirectory()) continue;
      if (!existsSync(join(realizedRoot, run.name, `${tree.name}.compile-result.yaml`)))
        findings.push(
          `realized/${run.name}/${tree.name}: realized source without realization evidence (no compile-result)`,
        );
    }
  }
  for (const rel of listFiles(realizedRoot, (path) => path.endsWith(".compile-result.yaml"))) {
    const resultPath = join(realizedRoot, rel);
    const treeRel = `realized/${rel.replace(/\.compile-result\.yaml$/, "")}`;
    const tree = resolve(root, treeRel);
    const result = readYamlFile(resultPath) ?? {};
    const where = `realized/${rel}`;
    if (result.status !== "succeeded")
      findings.push(`${where}: status is ${result.status}, not succeeded`);
    const provenance = result.provenance ?? {};
    const receipt = result.receipt ?? {};
    const recorded = provenance.incremental?.snapshot?.output_content_digests ?? {};
    const observed = Object.fromEntries(
      (provenance.target_observation?.observations ?? []).map((o) => [
        o.relative_path,
        o.observed_content_digest,
      ]),
    );
    if (!existsSync(tree)) {
      findings.push(`${where}: realized tree ${treeRel} is missing`);
      continue;
    }
    const files = listFiles(tree);
    for (const file of files) {
      const actual = sha256File(join(tree, file));
      if (!(file in recorded))
        findings.push(`${treeRel}/${file}: not produced by the compiler (unrecorded file)`);
      else if (recorded[file] !== actual)
        findings.push(
          `${treeRel}/${file}: edited after compilation (bytes ${actual}, receipt ${recorded[file]})`,
        );
      if (file in observed && observed[file] !== recorded[file])
        findings.push(
          `${treeRel}/${file}: receipt observation disagrees with the recorded output digest`,
        );
    }
    for (const file of Object.keys(recorded))
      if (!files.includes(file))
        findings.push(`${treeRel}/${file}: recorded output is missing from the tree`);
    if (receipt.output?.digest !== provenance.output_digest)
      findings.push(`${where}: receipt output digest does not match the provenance output digest`);
    if (expectedProducer) {
      const producer = receipt.producer_identity ?? {};
      for (const key of Object.keys(expectedProducer))
        if (producer[key] !== expectedProducer[key])
          findings.push(
            `${where}: producer ${key} is ${producer[key]}, not the qualified ${expectedProducer[key]}`,
          );
    }
    const match = findCompileRequest(root, treeRel);
    if (!match) {
      findings.push(`${where}: no compile request in semantic/ names output_root ${treeRel}`);
      continue;
    }
    const { request } = match;
    const pins = [];
    if (request.semantic_spec)
      pins.push(["semantic spec", request.semantic_spec.path, request.semantic_spec.digest]);
    for (const input of request.semantic_inputs ?? [])
      pins.push([`semantic input ${input.ref}`, input.path, input.digest]);
    for (const output of request.outputs ?? []) {
      if (output.template)
        pins.push([`template for ${output.id}`, output.template.path, output.template.digest]);
      if (output.asset)
        pins.push([`asset for ${output.id}`, output.asset.path, output.asset.digest]);
    }
    const profilePath = join(dirname(resolve(root, match.rel)), "compilation-profile.yaml");
    if (request.compilation_profile && existsSync(profilePath))
      pins.push([
        "compilation profile",
        relative(root, profilePath).replaceAll("\\", "/"),
        request.compilation_profile.digest,
      ]);
    for (const [label, path, digest] of pins) {
      const file = resolve(root, String(path));
      if (!existsSync(file)) findings.push(`${match.rel}: ${label} ${path} is missing`);
      else if (sha256File(file) !== digest)
        findings.push(`${match.rel}: ${label} ${path} changed since realization (stale evidence)`);
    }
    if (provenance.semantic_spec?.digest !== request.semantic_spec?.digest)
      findings.push(`${where}: realized from a different semantic spec than ${match.rel} pins`);
    const pinnedByResult = new Map((provenance.pinned_inputs ?? []).map((p) => [p.path, p.digest]));
    for (const [label, path, digest] of pins)
      if (pinnedByResult.has(path) && pinnedByResult.get(path) !== digest)
        findings.push(`${where}: ${label} ${path} differs between the request and the result`);
    const receiptInputs = new Set((receipt.inputs ?? []).map((input) => input.digest));
    if (request.semantic_spec && !receiptInputs.has(request.semantic_spec.digest))
      findings.push(`${where}: the compiler receipt does not bind the semantic spec digest`);
    for (const input of request.semantic_inputs ?? [])
      if (!receiptInputs.has(input.digest))
        findings.push(`${where}: the compiler receipt does not bind semantic input ${input.ref}`);
  }
  return findings;
}

/* --- E11: no duplicated or displaced generic realization authority --- */

const COMPILER_DIR_NAME = /^(l9[_-]semantic[_-]compiler(?:[_-]engine)?)$/i;

/** A vendored or forked compiler, or a local $select-style expansion engine. */
export function secondCompilerFindings(root) {
  const findings = [];
  const walk = (dir) => {
    const entries = readdirTolerant(dir);
    if (!entries) return;
    for (const entry of entries) {
      if (DEFAULT_SKIP_DIR_NAMES.includes(entry.name) || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      const rel = relative(root, path).replaceAll("\\", "/");
      if (entry.isDirectory()) {
        if (COMPILER_DIR_NAME.test(entry.name))
          findings.push(
            `${rel}: vendored or forked compiler directory (the compiler is consumed at its pin, D-20)`,
          );
        if (!rel.startsWith("tests/") && !rel.startsWith("docs/")) walk(path);
      } else if (entry.isFile()) {
        if (entry.name.endsWith(".py")) {
          const text = readFileSync(path, "utf8");
          if (/^[ \t]*(?:from|import)[ \t]+l9_semantic_compiler\b/m.test(text))
            findings.push(
              `${rel}: imports compiler internals (only the public CLI is consumed, D-20)`,
            );
        } else if (CODE_FILE.test(entry.name) && rel !== "scripts/validate-l9-boundaries.mjs") {
          const text = readFileSync(path, "utf8");
          if (/["'`]\$(?:select|literal)["'`]/.test(text))
            findings.push(
              `${rel}: implements compiler value expansion ($select/$literal) in Website-Bot`,
            );
        }
      }
    }
  };
  walk(root);
  return findings;
}

/* --- E9: only reviewed stages write the site tree; nothing writes realized/ --- */

/** The reviewed writers of the site tree (ctx.outputDir), each with its reason. */
export const SITE_TREE_WRITERS = new Map([
  ["src/pipeline/PipelineRunner.ts", "runner: resolves and resumes the output directory"],
  [
    "src/stages/SiteAssemblerStage.ts",
    "legacy assembly; rollback-only for accepted releases (D-10)",
  ],
  [
    "src/stages/PostHogSnippetStage.ts",
    "analytics shell transformation (L6 post-assembly-mutations)",
  ],
  [
    "src/stages/ImageValidationStage.ts",
    "image validation transformation (L6 post-assembly-mutations)",
  ],
  ["src/stages/SiteBuildStage.ts", "builds the tree; writes dist/"],
  ["src/stages/ClientSourcePublishStage.ts", "publishes the tree; reads only"],
  ["src/stages/VercelDeployStage.ts", "deploys the tree; reads only"],
  ["src/stages/CompilerRealizationStage.ts", "the contracted compiler realization stage (L6 6c)"],
]);

export function siteTreeWriterFindings(root, reviewed = SITE_TREE_WRITERS) {
  const findings = [];
  for (const top of ["src", "scripts", "packages"]) {
    const base = resolve(root, top);
    for (const rel of listFiles(base, (path) => CODE_FILE.test(path))) {
      const path = `${top}/${rel}`;
      if (path === "scripts/validate-l9-boundaries.mjs" || path.includes("/node_modules/"))
        continue;
      const text = readFileSync(join(base, rel), "utf8");
      if (/\b(?:ctx|context)\.outputDir\b/.test(text) && top === "src" && !reviewed.has(path))
        findings.push(
          `${path}: writes or reaches the site tree outside the reviewed realization and transformation stages`,
        );
      if (/["'`](?:\.\/)?realized\//.test(text))
        findings.push(
          `${path}: addresses realized/ directly (realized source is written only by the compiler)`,
        );
    }
  }
  return findings;
}

/* --- E13: one realization lifecycle; E10: rollback never regenerates --- */

const REALIZER_CONSTRUCTION =
  /\bnew\s+(SiteAssemblerStage|SiteBuildStage|CompilerRealizationStage)\s*\(/g;

/** The only reviewed place that constructs realization stages. */
export const REALIZER_ENTRY_POINTS = new Set(["src/pipeline/FactoryExecutionPlan.ts"]);

/**
 * Entry points that construct realization stages outside the plan today. Each is an
 * open typed finding (enforcement/obligations.yaml), reported on every run; the rule
 * blocks any new one.
 */
export const RECORDED_REALIZER_BYPASSES = new Map([
  ["scripts/validate-site-factory.ts", "C11-L7-F02"],
]);

export function realizerEntryFindings(
  root,
  reviewed = REALIZER_ENTRY_POINTS,
  recorded = RECORDED_REALIZER_BYPASSES,
) {
  const findings = [];
  const open = [];
  for (const top of ["src", "scripts", "packages"]) {
    const base = resolve(root, top);
    for (const rel of listFiles(base, (path) => CODE_FILE.test(path))) {
      const path = `${top}/${rel}`;
      if (path.includes("/node_modules/")) continue;
      const text = readFileSync(join(base, rel), "utf8");
      const stages = [...new Set([...text.matchAll(REALIZER_CONSTRUCTION)].map((m) => m[1]))];
      if (!stages.length || reviewed.has(path)) continue;
      if (recorded.has(path))
        open.push(
          `${path}: constructs ${stages.join(", ")} outside the plan (${recorded.get(path)})`,
        );
      else
        findings.push(
          `${path}: constructs ${stages.join(", ")} outside FactoryExecutionPlan (a second realization entry point)`,
        );
    }
  }
  return { findings, open };
}

const REALIZER_REFERENCE =
  /\b(SiteAssemblerStage|SiteBuildStage|CompilerRealizationStage|buildFactoryExecutionPlan|executeFactoryPlan)\b|["'`]site-assembler["'`]/;

/** Index of the brace that closes the block opening at `open`, or -1. */
function closingBrace(text, open) {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * E10: every block whose header names rollback (a function, method, branch or
 * case) restores an accepted artifact; it must not reach a realizer or the plan.
 */
export function rollbackBlockFindings(file, text) {
  const findings = [];
  for (let open = text.indexOf("{"); open !== -1; open = text.indexOf("{", open + 1)) {
    const start = Math.max(
      text.lastIndexOf(";", open - 1),
      text.lastIndexOf("}", open - 1),
      text.lastIndexOf("{", open - 1),
      open - 400,
    );
    const header = text.slice(start + 1, open);
    if (!/rollback|roll_back|roll-back/i.test(header)) continue;
    const close = closingBrace(text, open);
    const body = close === -1 ? text.slice(open) : text.slice(open, close + 1);
    const reached = REALIZER_REFERENCE.exec(body);
    if (reached) {
      const line = text.slice(0, open).split("\n").length;
      findings.push(
        `${file}:${line}: rollback reaches ${reached[0]} (rollback restores an accepted artifact; it never regenerates, D-13)`,
      );
    }
  }
  return findings;
}

export function rollbackFindings(root) {
  const findings = [];
  for (const top of ["src", "scripts", "packages"]) {
    const base = resolve(root, top);
    for (const rel of listFiles(base, (path) => CODE_FILE.test(path))) {
      const path = `${top}/${rel}`;
      if (path.includes("/node_modules/") || path === "scripts/validate-l9-boundaries.mjs")
        continue;
      findings.push(...rollbackBlockFindings(path, readFileSync(join(base, rel), "utf8")));
    }
  }
  return findings;
}

/** The qualified compiler identity, from the campaign pin (CAMPAIGN.yaml compiler_version). */
export function qualifiedProducer(root) {
  const campaign = resolve(root, "docs/campaigns/campaign-11-sce-gdr-02/CAMPAIGN.yaml");
  if (!existsSync(campaign)) return undefined;
  const version = readYamlFile(campaign)?.base?.compiler_version;
  return version ? { compiler: "l9-semantic-compiler", version: String(version) } : undefined;
}

/** Every compiler-only guard over one producer root. */
export function compilerNativeFindings(root) {
  const templatesRoot = resolve(root, "templates");
  const identities = clientIdentities(root);
  const realizers = realizerEntryFindings(root);
  return {
    findings: [
      ...semanticChannelFindings(root),
      ...templateIdentityFindings(templatesRoot, identities).map((f) => `templates/${f}`),
      ...opaqueAssetFindings(root),
      ...realizedIntegrityFindings(root, qualifiedProducer(root)),
      ...secondCompilerFindings(root),
      ...siteTreeWriterFindings(root),
      ...realizers.findings,
      ...rollbackFindings(root),
    ],
    open: realizers.open,
    clients: identities.length,
  };
}

function runCli() {
  const { contextRoot, classificationPath } = resolveClassificationLocations();
  const boundary = loadAndValidateClassification(classificationPath);
  const roots = resolveScanRoots(contextRoot);

  const violations = [];
  const walkStats = walkRoots(roots, {
    onFile: createFileInspector(contextRoot, violations),
  });

  // LLM router restoration guards (producer subtree only).
  const producerRoot = contextRoot === packRoot ? resolve(packRoot, "Website-Bot") : repoRoot;
  checkLlmRouterGuards(producerRoot, violations);

  // Compiler-only realization guards (ADR-0024, Campaign 11 L7).
  const compilerNative = existsSync(resolve(producerRoot, "src"))
    ? compilerNativeFindings(producerRoot)
    : { findings: [], open: [], clients: 0 };
  violations.push(...compilerNative.findings);

  if (violations.length)
    throw new Error(`forbidden boundary references:\n${violations.join("\n")}`);
  console.log(
    JSON.stringify(
      {
        ok: true,
        classification: "platform_application",
        protocol: boundary.protocol,
        layout: contextRoot === packRoot ? "pack" : "repository",
        packet_envelope_findings: 0,
        direct_peer_bypass_findings: 0,
        skipped_symlinks: walkStats.skipped_symlinks,
        skipped_symlink_roots: walkStats.skipped_symlink_roots,
        compiler_native_findings: 0,
        compiler_native_clients: compilerNative.clients,
        compiler_native_open_findings: compilerNative.open,
      },
      null,
      2,
    ),
  );
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runCli();
}
