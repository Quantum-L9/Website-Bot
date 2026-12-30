// L9_META: layer=realization, role=form_style_output, status=active, version=1.0.0
//
// The script that gives an embedded form the site's style ships only with a site whose lead-capture
// document asks for it (contact_form.match_site_style). Any other site has neither the file nor its
// route: a route that is declared and served by no file fails conformance (every-route-is-served-once).
import { leadCaptureAsksForStyle } from "./leadCapture.js";

export const FORM_STYLE_OUTPUT = "src/pages/form-style.js.ts";
export const FORM_STYLE_TEMPLATE = `templates/sce-gdr-02/${FORM_STYLE_OUTPUT}.template`;
const AFTER = "src/pages/theme.css.ts";

/** `outputs` with the form style script exactly when `leadCapture`, the site's document, asks for it. */
export function withFormStyleOutput<T extends { path: string }>(
  outputs: readonly T[],
  leadCapture: unknown,
  digestOf: (path: string) => string,
): T[] {
  const others = outputs.filter((output) => output.path !== FORM_STYLE_OUTPUT);
  if (!leadCaptureAsksForStyle(leadCapture)) return others;
  const at = others.findIndex((output) => output.path === AFTER);
  if (at === -1) throw new Error(`no ${AFTER} output to place ${FORM_STYLE_OUTPUT} after`);
  const script = {
    id: FORM_STYLE_OUTPUT,
    path: FORM_STYLE_OUTPUT,
    binding_chain: ["l9.binding/templated-text@1"],
    target_ir_contract: "l9.target-ir/templated-text@1",
    template: { path: FORM_STYLE_TEMPLATE, digest: digestOf(FORM_STYLE_TEMPLATE) },
    values: {},
  };
  return [...others.slice(0, at + 1), script as unknown as T, ...others.slice(at + 1)];
}
