// L9_META: layer=realization, role=lead_form_preview, status=active, version=1.0.0
//
// A lead form file as a page a person can try: every question, condition and message of it, on one
// screen, before any form exists at the provider. It is for review only. It sends nothing, loads
// nothing, and no site ships it.
import {
  fieldsOf,
  isMultiple,
  type LeadForm,
  type LeadFormField,
  pathAnchor,
  patternOf,
} from "./leadForm.js";

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const e = escapeHtml;

/** The mark of an optional question; none where its own label already ends in "(optional)". */
const optionalMark = (field: LeadFormField): string =>
  field.required || /\(optional\)\s*$/i.test(field.label)
    ? ""
    : ' <span class="optional">Optional</span>';

/** One question. `scope` keeps ids apart: a question without a path stands once in every panel. */
function control(field: LeadFormField, scope: string): string {
  const id = `${scope}-${field.id}`;
  const label = `<span data-label>${e(field.label)}</span>${optionalMark(field)}`;
  const help = field.help ? `<small id="${id}-help">${e(field.help)}</small>` : "";
  const described = `aria-describedby="${field.help ? `${id}-help ` : ""}${id}-error"`;
  const error = `<p class="error" id="${id}-error" hidden></p>`;
  const condition = field.show_if
    ? ` data-when="${scope}-${field.show_if.field}" data-equals="${e(field.show_if.equals)}" hidden`
    : "";
  const labels = field.label_by
    ? ` data-labels="${e(JSON.stringify({ ...field.label_by, field: undefined }))}" data-label-from="${scope}-${field.label_by.field}"`
    : "";
  const pattern = patternOf(field);
  const rules = [
    `data-control="${field.control}"`,
    ...(field.required ? ["data-required"] : []),
    ...(pattern ? [`data-pattern="${e(pattern)}"`] : []),
    ...(field.count ? [`data-min="${field.count.min}" data-max="${field.count.max}"`] : []),
    ...(field.accept ? [`data-accept="${field.accept.join(" ")}"`] : []),
  ].join(" ");
  const open = `<div class="field ${field.control}" id="${id}-field" ${rules}${condition}${labels}>`;
  const required = field.required ? ' aria-required="true"' : "";
  if (field.control === "radio" || field.control === "buttons") {
    const type = isMultiple(field) ? "checkbox" : "radio";
    const choices = (field.options ?? [])
      .map(
        (option) =>
          `<label class="choice"><input type="${type}" name="${id}" value="${e(option.code)}"><span>${e(option.label)}</span></label>`,
      )
      .join("");
    return `${open}<fieldset ${described}><legend>${label}</legend>${help}<div class="choices">${choices}</div></fieldset>${error}</div>`;
  }
  const attributes = `id="${id}" name="${id}" ${described}${required}`;
  const head = `<label for="${id}">${label}</label>${help}`;
  if (field.control === "select") {
    const choices = (field.options ?? [])
      .map((option) => `<option value="${e(option.code)}">${e(option.label)}</option>`)
      .join("");
    return `${open}${head}<select ${attributes}><option value="">Select</option>${choices}</select>${error}</div>`;
  }
  if (field.control === "upload") {
    const accept = (field.accept ?? []).map((type) => `.${type}`).join(",");
    return `${open}${head}<div class="drop"><span data-files>Choose files</span><input type="file" multiple accept="${accept}" ${attributes}></div>${error}</div>`;
  }
  const hint = field.placeholder ? ` placeholder="${e(field.placeholder)}"` : "";
  if (field.control === "textarea")
    return `${open}${head}<textarea rows="3" ${attributes}${hint}></textarea>${error}</div>`;
  const type = field.control === "text" ? "text" : field.control;
  const mode = field.validation?.inputmode ? ` inputmode="${field.validation.inputmode}"` : "";
  return `${open}${head}<input type="${type}" ${attributes}${hint}${mode}>${error}</div>`;
}

function panel(form: LeadForm, index: number): string {
  const path = form.paths.options[index];
  if (!path) return "";
  const scope = pathAnchor(form, path.code);
  const fields = fieldsOf(form, path.code);
  const body = fields
    .filter((field) => !field.under)
    .map((field) =>
      field.control === "toggle"
        ? `<details class="field toggle"><summary>${e(field.label)}${optionalMark(field)}${field.help ? `<small>${e(field.help)}</small>` : ""}</summary>${fields
            .filter((inner) => inner.under === field.id)
            .map((inner) => control(inner, scope))
            .join("")}</details>`
        : control(field, scope),
    )
    .join("");
  const { included } = form;
  const shown = included && (included.path ?? form.paths.options[0]?.code) === path.code;
  const list = shown
    ? `<div class="included"><strong>${e(included.label)}</strong><ul>${included.items.map((item) => `<li>${e(item)}</li>`).join("")}</ul></div>`
    : "";
  return `<form class="panel" id="${scope}" novalidate hidden aria-labelledby="${scope}-heading"><h2 id="${scope}-heading">${e(path.heading)}</h2>${
    path.intro ? `<p>${e(path.intro)}</p>` : ""
  }${list}${body}${form.assurance ? `<p class="assurance">${e(form.assurance)}</p>` : ""}<button type="submit">${e(path.submit)}</button><p class="outcome" role="status"></p></form>`;
}

const STYLE = `
:root{--accent:#1f4e79;--tint:#e6eef6;--text:#15202b;--line:#75808b;--error:#9b1c1c}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;padding:1rem;background:#f4f4f1;color:var(--text);font:16px/1.5 system-ui,sans-serif}
main{max-width:46rem;margin:0 auto;padding:clamp(1rem,4vw,2.25rem);background:#fff;border-radius:24px}
.note{margin:0 auto 1rem;max-width:46rem;font-size:.9rem}
fieldset{border:0;margin:0;padding:0;min-width:0}legend{padding:0}
.switch{display:grid;grid-auto-columns:1fr;grid-auto-flow:column;gap:4px;padding:5px;border-radius:28px;background:#ecece6}
.switch label{position:relative;display:flex;align-items:center;justify-content:center;min-height:48px;padding:.5rem;border-radius:24px;text-align:center;font-weight:600;line-height:1.2;cursor:pointer}
.switch input,.buttons input,.drop input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.switch label:has(:checked){background:var(--accent);color:#fff}
h2{margin:1.75rem 0 .25rem;font-size:1.75rem;line-height:1.2}
.field{margin-top:1.35rem}.field>label,legend{font-weight:600}small{display:block;font-weight:400}
.optional{font-weight:400;font-size:.875rem}
.field>input,select,textarea{display:block;width:100%;min-height:48px;margin-top:.4rem;padding:.6rem .9rem;border:1px solid var(--line);border-radius:12px;background:#fff;color:inherit;font:inherit}
.choices{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin-top:.4rem}
.choice{position:relative;display:flex;align-items:center;gap:.6rem;min-height:44px;cursor:pointer}
.choice input{width:1.2rem;height:1.2rem;accent-color:var(--accent)}
.buttons .choices{gap:.5rem}.buttons .choice{padding:.5rem 1rem;border:1px solid var(--line);border-radius:999px}
.buttons .choice:has(:checked){border-color:var(--accent);background:var(--tint);font-weight:600}
.buttons .choice:has(:checked) span:before{content:"\\2713\\00a0"}
.drop{position:relative;margin-top:.4rem;padding:1.4rem;border:1.5px dashed var(--line);border-radius:16px;text-align:center}
summary{padding:.8rem 1rem;border-radius:14px;background:#f1f1ec;font-weight:600;cursor:pointer}
.included{margin-top:1rem;padding:1rem 1.25rem;border-radius:16px;background:#f1f1ec}.included ul{margin:.25rem 0 0;padding-left:1.2rem}
button{min-height:52px;margin-top:1rem;padding:.8rem 2rem;border:0;border-radius:999px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
.error{margin:.35rem 0 0;color:var(--error);font-weight:600}[aria-invalid=true]{border-color:var(--error);border-width:2px}
:is(input,select,textarea,button,summary):focus-visible,:is(.switch label,.buttons .choice,.drop):has(:focus-visible){outline:3px solid var(--text);outline-offset:2px}
@media(max-width:30rem){button{width:100%}.switch label{font-size:.95rem}}`;

const SCRIPT = `
const states = JSON.parse(document.getElementById("states").textContent);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const open = (anchor) => {
  for (const panel of all(".panel")) panel.hidden = panel.id !== anchor;
  for (const input of all(".switch input")) input.checked = input.value === anchor;
};
const first = all(".switch input")[0].value;
const asked = () => (all(".panel").some((panel) => "#" + panel.id === location.hash) ? location.hash.slice(1) : first);
addEventListener("hashchange", () => open(asked()));
open(asked());
for (const input of all(".switch input")) input.addEventListener("change", () => { history.replaceState(null, "", "#" + input.value); open(input.value); });
const answer = (id) => { const own = document.getElementById(id); return own ? own.value : all('[name="' + id + '"]:checked').map((input) => input.value)[0] || ""; };
const refresh = () => {
  for (const field of all("[data-when]")) field.hidden = answer(field.dataset.when) !== field.dataset.equals;
  for (const field of all("[data-labels]")) {
    const text = field.querySelector("[data-label]");
    text.dataset.own ??= text.textContent;
    text.textContent = JSON.parse(field.dataset.labels)[answer(field.dataset.labelFrom)] || text.dataset.own;
  }
};
document.addEventListener("change", (event) => {
  refresh();
  if (event.target.type !== "file") return;
  const count = event.target.files.length;
  event.target.previousElementSibling.textContent = count ? count + (count === 1 ? " file" : " files") : "Choose files";
});
const problem = (field) => {
  const { control, pattern, min, max, accept } = field.dataset;
  const required = "required" in field.dataset;
  const inputs = all("input,select,textarea", field);
  if (control === "upload") {
    const files = [...inputs[0].files];
    if (files.length < Number(min)) return states.photo_missing || states.missing;
    if (files.length > Number(max)) return "Please choose up to " + max;
    return files.every((file) => accept.split(" ").includes(file.name.split(".").at(-1).toLowerCase())) ? "" : states.file_type || "Please choose: " + accept;
  }
  if (control === "radio" || control === "buttons") return required && !inputs.some((input) => input.checked) ? states.missing : "";
  const value = inputs[0].value.trim();
  if (!value) return required ? states.missing : "";
  if (pattern && !new RegExp(pattern).test(value)) return "Please check this answer";
  return inputs[0].checkValidity() ? "" : "Please check this answer";
};
for (const panel of all(".panel")) panel.addEventListener("submit", (event) => {
  event.preventDefault();
  let bad;
  for (const field of all(".field[data-control]", panel)) {
    const text = field.hidden ? "" : problem(field);
    const line = field.querySelector(".error");
    line.textContent = text;
    line.hidden = !text;
    for (const input of all("input,select,textarea", field)) text ? input.setAttribute("aria-invalid", "true") : input.removeAttribute("aria-invalid");
    if (text && !bad) bad = field;
  }
  panel.querySelector(".outcome").textContent = bad ? "Please check the marked questions." : states.sent;
  if (!bad) return;
  const fold = bad.closest("details");
  if (fold) fold.open = true;
  bad.querySelector("input,select,textarea").focus();
});`;

export function leadFormPreview(form: LeadForm): string {
  const choices = form.paths.options
    .map(
      ({ code, label }) =>
        `<label><input type="radio" name="path" value="${pathAnchor(form, code)}"><span>${e(label)}</span></label>`,
    )
    .join("");
  const states = JSON.stringify(form.states).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Lead form preview</title><style>${STYLE}</style></head>
<body><p class="note">Preview for review. It sends nothing.</p><main><fieldset><legend>${e(form.paths.label)}</legend><div class="switch">${choices}</div></fieldset>${form.paths.options.map((_, index) => panel(form, index)).join("")}</main>
<script type="application/json" id="states">${states}</script><script>${SCRIPT}</script></body></html>
`;
}
