// L9_META: layer=test, role=presentation_boundary_audit_helpers, status=active, version=1.0.0
//
// Shared fixtures of the campaign-10 independent audit of Website-Bot PR #406
// (tests/unit/build-sandbox-*audit-406.test.ts): a shell page with a generated
// body slot, a built-dist writer, and the trusted-shell boundary run against a
// reference built without the generated body. Extracted unchanged from the
// three audit files (CTO ruling: mechanical extraction only).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { presentationBoundary } from "../../src/build-sandbox/postvalidate.js";

export const ACCEPTED = [
  "We are a family-run roofing company serving Travis County since 2009.",
  "We do not offer financing, and we are not the cheapest roofer in town.",
];
export const LABELS = new Set(["Menu"]);

export function page(slot: string): string {
  return `<!doctype html><html lang="en"><head><title>Repair | Acme Roofing</title><link rel="canonical" href="https://www.acme.example/repair/"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme Roofing"}</script><link rel="stylesheet" href="/_astro/shell.css"></head><body><nav><a href="/">Home</a></nav><main><div data-presentation-body>${slot}</div></main><footer>Acme Roofing</footer></body></html>`;
}

export function dist(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "audit-406-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

export const SHELL_FILES = {
  "_astro/shell.css": "body{margin:0}",
  "robots.txt": "User-agent: *\nAllow: /\n",
};

export function boundary(slot: string, extra: Record<string, string> = {}) {
  const reference = dist({ ...SHELL_FILES, "repair/index.html": page("") });
  const candidate = dist({ ...SHELL_FILES, ...extra, "repair/index.html": page(slot) });
  try {
    return presentationBoundary({
      candidateDir: candidate,
      referenceDir: reference,
      routes: ["/repair"],
      accepted: ACCEPTED,
      labels: LABELS,
    });
  } finally {
    rmSync(candidate, { recursive: true, force: true });
    rmSync(reference, { recursive: true, force: true });
  }
}
