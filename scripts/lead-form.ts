// L9_META: layer=cli, role=lead_form_setup, status=active, version=1.0.0
//
// Check a client's lead form file, and write from it what a person needs to make the forms at the
// provider and to review them first (src/realization/leadForm.ts).
//
//   npx tsx scripts/lead-form.ts --form <lead-form.yaml>               check it
//   npx tsx scripts/lead-form.ts --form <lead-form.yaml> --out <dir>   and write setup.md, one
//                                                       <path>.prompt.txt for each path, preview.html
//
// Nothing is sent anywhere, and nothing at the provider is read or changed.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { readLeadForm } from "../src/realization/leadForm.js";
import { leadFormPreview } from "../src/realization/leadFormPreview.js";
import { setupPrompt, setupSheet } from "../src/realization/leadFormSetup.js";

const { values } = parseArgs({ options: { form: { type: "string" }, out: { type: "string" } } });
if (!values.form) throw new Error("usage: --form <lead-form.yaml> [--out <dir>]");
const form = readLeadForm(values.form);
const { out } = values;
if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "setup.md"), setupSheet(form));
  writeFileSync(join(out, "preview.html"), leadFormPreview(form));
  for (const path of form.paths.options)
    writeFileSync(join(out, `${path.code}.prompt.txt`), setupPrompt(form, path));
}
console.log(
  JSON.stringify({
    client: form.client_id,
    paths: form.paths.options.map((path) => path.code),
    fields: form.fields.length,
    ...(out ? { out } : {}),
  }),
);
