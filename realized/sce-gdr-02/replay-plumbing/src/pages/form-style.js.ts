// L9_META: layer=generated_site, role=trusted_shell_form_style, status=generated (SCE-GDR-02).
// biome-ignore-all format: compiler output (SCE-GDR-02); its bytes are pinned by digest
// form-style.js, owned by the trusted shell and built only for a site whose DomainSpec sets
// contact_form.match_site_style: an unasked site ships no script. The page loads it as a file of its
// own origin, so the policy needs no exception.
//
// Cognito's own embed protocol, as its iframe.js speaks it, without loading that script: the frame
// greets, is answered, and from then on takes a stylesheet and reports its height. Only messages of
// a form frame on Cognito's origin are read, and nothing a visitor types is ever in them.
import { leadCapture } from "../data/site";

const SCRIPT = `const ORIGIN = "https://www.cognitoforms.com";
const theme = getComputedStyle(document.documentElement);
const token = (name, other) => theme.getPropertyValue(name).trim() || other;
const button = token("--color-accent-strong", token("--color-accent", "inherit"));
const text = token("--color-text", "inherit");
const line = token("--color-rule", "currentColor");
const type = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const settings = [
  ...["primary", "button-primary__background-color", "button-primary__border-color", "button-secondary__color", "button-secondary__border-color", "a__color", "highlight", "input-highlight"].map((name) => [name, button]),
  ...["color", "label__color", "header__color", "heading__color", "input__color"].map((name) => [name, text]),
  ...["font-family", "label__font-family", "header__font-family", "heading__font-family", "button-primary__font-family", "button-secondary__font-family"].map((name) => [name, type]),
  ["font-size", "16px"], ["label__font-size", "1em"], ["header__font-size", "1.6em"], ["button-primary__font-weight", "600"],
  ["input__border-radius", "12px"], ["input__border-color", line], ["checkable__border-color", text],
  ["button-primary__border-radius", "999px"], ["button-secondary__border-radius", "999px"],
];
const css = \`.cog-cognito.cog-form { \${settings.map(([name, value]) => \`--\${name}: \${value} !important;\`).join(" ")} } .cog-cognito .cog-button--primary { min-height: 3rem; padding-inline: 1.75rem; }\`;
const frames = [...document.querySelectorAll("iframe.lead-form-embed")];
const styled = new WeakSet();
addEventListener("message", (event) => {
  const frame = frames.find((entry) => entry.contentWindow === event.source);
  const message = event.data;
  if (!frame || event.origin !== ORIGIN || typeof message !== "object" || message === null) return;
  const post = (body) => frame.contentWindow?.postMessage(body, ORIGIN);
  if (message.type === "cog-handshake" && !styled.has(frame)) {
    styled.add(frame);
    post({ type: "cog-handshake" });
    post({ type: "cog-form-event", id: 0, data: { type: "setCss", data: { css }, defaultPrevented: false } });
  }
  if (message.type !== "cog-form-event") return;
  const { type: name, data } = message.data ?? {};
  if (name === "resize" && typeof data?.height === "number") {
    const height = data.isDelta ? frame.offsetHeight + data.height : data.height;
    if (height > 100) frame.style.height = \`\${Math.ceil(height)}px\`;
  }
  if (name === "scrollToTop") frame.scrollIntoView({ block: "start" });
  post({ type: "cog-ack", id: message.id, data: message.data });
});
`;

// A response without a body writes no file.
export function GET(): Response {
  return new Response(leadCapture.match_site_style ? SCRIPT : null, { headers: { "Content-Type": "text/javascript; charset=utf-8" } });
}
