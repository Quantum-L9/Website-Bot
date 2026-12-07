// L9_META: layer=build_sandbox, role=static_prevalidator, status=active, version=1.0.0
//
// Static first filter for generated presentation source (ADR-0023 §3, the
// spike's prevalidate.mjs). It runs on the host before the sandbox. It is NOT
// the security boundary: the spike proved obfuscation gets past any token
// denylist (controls N1b, N5b-d, N7b), and the container plus the post-build
// validator are what contain those. Its value is early, explainable rejection
// and the structural allowlists: layout, file names, extensions, sizes,
// imports and no config or package files.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface PrevalidateFinding {
  file: string;
  rule: string;
  detail: string;
}

export interface PrevalidateReport {
  verdict: "PASS" | "BLOCK";
  files: number;
  bytes: number;
  findings: PrevalidateFinding[];
}

export const PREVALIDATE_LIMITS = {
  files: 64,
  fileBytes: 64 * 1024,
  totalBytes: 512 * 1024,
  depth: 6,
} as const;

/**
 * The output envelope (ADR-0023 §3): `src/generated/<top>/...`. A generated
 * body ships no JavaScript of any kind (CTO decision on #406, 2026-12-05): all
 * interactivity comes from shell-owned primitives, so every visible text stays
 * checkable at build time. There is no `scripts/` directory and no `.js` file.
 */
export const GENERATED_TOP_LEVEL: ReadonlySet<string> = new Set([
  "routes",
  "parts",
  "styles",
  "art",
]);
export const GENERATED_EXTENSIONS: ReadonlySet<string> = new Set([".astro", ".css", ".svg"]);
/** Shell modules a generated file may import. */
export const SHELL_IMPORTS: ReadonlySet<string> = new Set(["@shell/types", "@shell/primitives"]);

const NAME = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9]+)?$/i;
const FORBIDDEN_NAME =
  /(^|\.)(config|middleware|env\.d)\b|^package(-lock)?\.json$|^tsconfig|^\.npmrc|^\.env|^robots\.txt$|^sitemap/i;
const SVG_NAMESPACE = /http:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink)/g;

const FORBIDDEN_TOKENS: ReadonlyArray<readonly [string, RegExp]> = [
  ["process", /\bprocess\b/],
  ["import.meta", /import\.meta/],
  ["require(", /\brequire\s*\(/],
  ["dynamic import()", /\bimport\s*\(/],
  ["eval", /\beval\b/],
  ["Function constructor", /\bFunction\s*\(|new\s+Function\b/],
  ["constructor access", /\bconstructor\b|__proto__|\bprototype\b/],
  ["globalThis/global", /\bglobalThis\b|\bglobal\b/],
  ["Reflect/Proxy", /\bReflect\b|\bnew\s+Proxy\b/],
  ["fetch(", /\bfetch\s*\(/],
  ["XMLHttpRequest", /XMLHttpRequest/],
  ["WebSocket/EventSource", /\bWebSocket\b|\bEventSource\b/],
  ["sendBeacon", /sendBeacon/],
  [
    "node builtins",
    /['"`](node:|fs|fs\/promises|child_process|net|http|https|http2|dgram|dns|tls|os|vm|worker_threads|cluster|module|inspector)['"`]/,
  ],
  ["Astro.glob / astro: virtual", /Astro\.glob|['"`]astro:/],
  ["set:html", /set:html/],
  ["is:inline", /is:inline/],
  ["define:vars", /define:vars/],
  ["<script> (no generated JavaScript)", /<\s*script\b/i],
  ["client: hydration directive", /\bclient:[a-z]/i],
  [
    "head-owned / embedding tag",
    /<\s*(head|title|link|meta|base|iframe|object|embed|form|frame|portal|nav|header|footer)\b/i,
  ],
  ["inline event handler", /\son[a-z]+\s*=/i],
  ["inline style attribute", /\sstyle\s*=/i],
  ["javascript: URL", /javascript:/i],
  ["vite/astro plugin or integration", /\bintegrations\b|\bvitePlugin|defineConfig|\bplugins\s*:/],
  ["document.cookie/storage", /document\.cookie|localStorage|sessionStorage|indexedDB/],
  ["navigation/redirect", /location\s*\.\s*(href|assign|replace)|window\.open/],
  ["external URL", /(https?:)?\/\/[a-z0-9-]+\.[a-z]/i],
  ["data: URL", /\bdata:[a-z]/i],
  ["srcdoc", /\bsrcdoc\b/i],
];

/**
 * Validates a generated tree (the `src/generated/` directory of an assembled
 * project). A missing tree is a PASS with zero files: the registry renders.
 */
export function prevalidateGenerated(generatedDir: string): PrevalidateReport {
  const findings: PrevalidateFinding[] = [];
  const block = (file: string, rule: string, detail: string) =>
    findings.push({ file, rule, detail });
  if (!existsSync(generatedDir)) return { verdict: "PASS", files: 0, bytes: 0, findings };
  if (lstatSync(generatedDir).isSymbolicLink()) {
    block(".", "symlink", "the generated root is a symbolic link");
    return { verdict: "BLOCK", files: 0, bytes: 0, findings };
  }
  const root = realpathSync(resolve(generatedDir));
  let files = 0;
  let bytes = 0;

  const scan = (absolute: string, file: string) => {
    const text = readFileSync(absolute, "utf8").replace(SVG_NAMESPACE, "SVGNS");
    for (const [rule, pattern] of FORBIDDEN_TOKENS) {
      const match = text.match(pattern);
      if (match) block(file, "forbidden-token", `${rule}: ${JSON.stringify(match[0])}`);
    }
    const specifiers: string[] = [];
    // Specifiers are matched where they occur, never through the clause before
    // them: `from "x"` (static import and re-export), `import "x"` and
    // `import("x")`. Neither pattern backtracks across the file, and anything
    // shaped like a specifier is checked, so the scan stays linear and fails closed.
    for (const match of text.matchAll(/\bfrom\s*["'`]([^"'`]+)["'`]/g))
      specifiers.push(match[1] ?? "");
    for (const match of text.matchAll(/\bimport\s*\(?\s*["'`]([^"'`]+)["'`]/g))
      specifiers.push(match[1] ?? "");
    for (const match of text.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/g))
      specifiers.push(match[1] ?? "");
    for (const match of text.matchAll(/url\(\s*["']?([^"')\s]+)/g)) {
      const target = (match[1] ?? "").trim();
      if (!target.startsWith("#")) specifiers.push(target);
    }
    for (const specifier of specifiers) {
      if (SHELL_IMPORTS.has(specifier)) continue;
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
        block(file, "import", `not allowlisted: ${specifier}`);
        continue;
      }
      if (isAbsolute(specifier) || specifier.includes("\\") || specifier.includes("?")) {
        block(file, "import", `bad specifier: ${specifier}`);
        continue;
      }
      const target = resolve(dirname(absolute), specifier);
      if (!(target + sep).startsWith(root + sep))
        block(file, "import-containment", `escapes the generated tree: ${specifier}`);
      else if (!existsSync(target)) block(file, "import", `missing target: ${specifier}`);
      else if (!GENERATED_EXTENSIONS.has(extname(target).toLowerCase()))
        block(file, "import", `target type: ${specifier}`);
    }
  };

  const walk = (directory: string, depth: number) => {
    if (depth > PREVALIDATE_LIMITS.depth) {
      block(relative(root, directory), "depth", "nested too deep");
      return;
    }
    for (const name of readdirSync(directory)) {
      const absolute = join(directory, name);
      const file = relative(root, absolute);
      if (!NAME.test(name))
        block(file, "name", "dotfile, space, traversal or unexpected characters");
      if (FORBIDDEN_NAME.test(name))
        block(
          file,
          "forbidden-file",
          "config, package, env, robots or sitemap files cannot be generated",
        );
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        block(file, "symlink", "symbolic links are not allowed");
        continue;
      }
      if (depth === 0 && !GENERATED_TOP_LEVEL.has(name))
        block(
          file,
          "layout",
          `top-level entry must be one of ${[...GENERATED_TOP_LEVEL].join(", ")}`,
        );
      if (stat.isDirectory()) {
        walk(absolute, depth + 1);
        continue;
      }
      if (!stat.isFile()) {
        block(file, "file-type", "not a regular file");
        continue;
      }
      if (stat.nlink > 1) block(file, "hardlink", "hard-linked file");
      const extension = extname(name).toLowerCase();
      if (!GENERATED_EXTENSIONS.has(extension)) {
        block(file, "extension", extension || "(none)");
        continue;
      }
      files += 1;
      bytes += stat.size;
      if (stat.size > PREVALIDATE_LIMITS.fileBytes) block(file, "file-size", `${stat.size} bytes`);
      scan(absolute, file);
    }
  };

  walk(root, 0);
  if (files > PREVALIDATE_LIMITS.files) block(".", "file-count", `${files} files`);
  if (bytes > PREVALIDATE_LIMITS.totalBytes) block(".", "total-size", `${bytes} bytes`);
  return { verdict: findings.length > 0 ? "BLOCK" : "PASS", files, bytes, findings };
}
