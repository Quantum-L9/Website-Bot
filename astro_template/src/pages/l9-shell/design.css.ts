// L9_META: layer=template, role=shell_design_endpoint, status=active, version=1.0.0
//
// Emits /l9-shell/design.css at build time (static output): the trusted shell's
// design tokens and @font-face rules as an external stylesheet, so no inline
// style is needed (ADR-0023 §1, CSP).
import type { APIRoute } from "astro";
import { shellDesign } from "../../lib/shellDesign";
import { siteConfig } from "../../lib/siteConfig";

export const GET: APIRoute = () =>
  new Response(
    shellDesign(siteConfig.designTokens as unknown as Record<string, string | undefined>).css,
    { headers: { "Content-Type": "text/css; charset=utf-8" } },
  );
