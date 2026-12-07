// L9_META: layer=template, role=shell_design_stylesheet, status=active, version=1.0.0
//
// The trusted shell's design stylesheet (ADR-0023 §1, CSP). The layout
// direction tokens, design-system v2 roles and the self-hosted @font-face
// rules used to be an inline `style=` attribute on <html> and an inline
// <style> block; the static Content-Security-Policy allows neither, so they
// are served as one external file, /l9-shell/design.css, built from the same
// tokens by src/pages/l9-shell/design.css.ts. Values are unchanged.

import {
  type CatalogFont,
  DEFAULT_FONT_FAMILY,
  findCatalogFont,
  fontFaceCss,
  fontStack,
} from "../styles/fontCatalog";

export const SHELL_DESIGN_HREF = "/l9-shell/design.css";

// Layout direction (WB-QAP-04): tokens DesignIntelligenceStage derived from
// approved design direction. A group is emitted only when every token in it is
// present and well formed, so an unconfigured site gets no data-design and the
// canonical styles apply unchanged.
const LAYOUT_GROUPS: Record<string, Record<string, string>> = {
  type: { layout_fs_h1: "--fs-h1", layout_fs_h2: "--fs-h2", layout_fs_h3: "--fs-h3" },
  space: { layout_section_space: "--section-space", layout_flow_gap: "--flow-gap" },
  width: { layout_content_width: "--content-width" },
  radius: { layout_radius: "--radius" },
  surface: { layout_surface: "--surface" },
  contrast: { layout_on_primary: "--color-on-primary" },
};
// Design system v2: contrast-safe colour roles and the type/spacing scale
// DesignIntelligenceStage derived (ds_* tokens). Each is applied on its own
// when present and well formed; global.css falls back to colour-mix() defaults.
const DS_VARS: Record<string, string> = {
  ds_text: "--ds-text",
  ds_surface: "--ds-surface",
  ds_field: "--ds-field",
  ds_muted: "--ds-muted",
  ds_ink: "--ds-ink",
  ds_on_primary: "--ds-on-primary",
  ds_control_border: "--ds-control-border",
  ds_divider: "--ds-divider",
  ds_fs_display: "--step-display",
  ds_fs_h1: "--step-h1",
  ds_fs_h2: "--step-h2",
  ds_fs_h3: "--step-h3",
  ds_fs_h4: "--step-h4",
  ds_section_space: "--space-section",
};
const SAFE_CSS_VALUE = /^[#a-z0-9.,()% +-]+$/i;

export interface ShellDesign {
  /** Values of the <html data-design> attribute. */
  designGroups: string[];
  /** Custom properties, each `--name:value`. */
  designVars: string[];
  /** Font files to preload. */
  preloadFonts: string[];
  /** The whole external stylesheet. */
  css: string;
}

export function shellDesign(designTokens: Record<string, string | undefined>): ShellDesign {
  const designGroups: string[] = [];
  const designVars: string[] = [];
  for (const [group, keys] of Object.entries(LAYOUT_GROUPS)) {
    const entries = Object.entries(keys).map(
      ([token, cssVar]) => [cssVar, designTokens[token]] as const,
    );
    if (!entries.every(([, value]) => typeof value === "string" && SAFE_CSS_VALUE.test(value)))
      continue;
    designGroups.push(group);
    for (const [cssVar, value] of entries) designVars.push(`${cssVar}:${value}`);
  }
  for (const [token, cssVar] of Object.entries(DS_VARS)) {
    const value = designTokens[token];
    if (typeof value === "string" && SAFE_CSS_VALUE.test(value))
      designVars.push(`${cssVar}:${value}`);
  }
  // Self-hosted fonts (fontCatalog.ts): only catalog families can load, so the
  // stack and @font-face come from the catalog, never from free text.
  const headingFont = findCatalogFont(designTokens.font_heading);
  const bodyFont = findCatalogFont(designTokens.font_body);
  if (headingFont) designVars.push(`--font-heading:${fontStack(headingFont)}`);
  if (bodyFont) designVars.push(`--font-body:${fontStack(bodyFont)}`);
  const fallback = findCatalogFont(DEFAULT_FONT_FAMILY);
  if (!fallback) throw new Error(`font catalog is missing ${DEFAULT_FONT_FAMILY}`);
  const usedFonts: CatalogFont[] = [headingFont ?? fallback, bodyFont ?? fallback];
  const preloadFonts = [
    ...new Set(usedFonts.flatMap((font) => (font.faces[0] ? [font.faces[0].file] : []))),
  ];
  // `html:root` outranks the template's `:root` defaults wherever the bundled
  // stylesheet lands in <head>, as the inline style attribute did.
  const rootRule = designVars.length > 0 ? `html:root{${designVars.join(";")}}\n` : "";
  return { designGroups, designVars, preloadFonts, css: `${rootRule}${fontFaceCss(usedFonts)}\n` };
}
