// L9_META: layer=generated_site, role=trusted_shell_theme, status=generated (SCE-GDR-02).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// The theme stylesheet, owned by the trusted shell: the presentation spec's design tokens as custom
// properties on the document, and one @font-face per type-role family whose font file the compile
// request shipped under public/fonts. It is a stylesheet file, built once, so the page carries no
// inline style attribute and no inline <style> element (trusted-shell policy, R-03).
import { presentation } from "../data/site";
import { opensWithPicture, themeVariables, toneRules, transitionRules, typeFaces } from "../lib/presentation";

export function GET(): Response {
  const variables = Object.entries(themeVariables())
    .map(([name, value]) => `--${name}: ${value};`)
    .join(" ");
  // Listed at build time by a lazy glob, which imports nothing. A family that is not shipped is
  // not declared, so no request is made for a missing file.
  const shipped = new Set(Object.keys(import.meta.glob("/public/fonts/*.woff2")).map((path) => path.replace(/^\/public/, "")));
  // font-display is optional: a preloaded face is used from the first paint and is never swapped
  // in afterwards, so type never shifts the layout once the page has rendered. A site with a page that
  // opens with a picture does not preload there, so its faces are swapped in when they arrive.
  const display = presentation.routes.some((route) => opensWithPicture(route.route)) ? "swap" : "optional";
  const faces = typeFaces()
    .filter((face) => shipped.has(face.file))
    .map((face) => `@font-face { font-family: '${face.family}'; font-style: normal; font-weight: 100 900; font-display: ${display}; src: url('${face.file}') format('woff2'); }`);
  return new Response(`${[`:root { ${variables} }`, ...toneRules(), ...faces, ...transitionRules()].join("\n")}\n`, { headers: { "Content-Type": "text/css; charset=utf-8" } });
}
