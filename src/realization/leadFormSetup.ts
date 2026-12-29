// L9_META: layer=realization, role=lead_form_setup, status=active, version=1.0.0
//
// What a person needs to make a client's forms at the provider, written from its lead form file: one
// form for each path. A form that held every path would let a required question of one path hold back
// the other until someone had set a condition on every field.
//
// Two texts for each path: a request the provider's own form generator builds from, and a sheet to
// check the result against. The provider reads no form definition from a file.
import {
  fieldsOf,
  isMultiple,
  type LeadForm,
  type LeadFormControl,
  type LeadFormField,
  type LeadFormPath,
  patternOf,
} from "./leadForm.js";

const FIELD_TYPE: Record<Exclude<LeadFormControl, "buttons">, string> = {
  text: "Textbox, single line",
  textarea: "Textbox, multiple lines",
  email: "Email",
  tel: "Phone",
  radio: "Choice, radio buttons",
  select: "Choice, drop down",
  upload: "File upload",
  toggle: "Yes/No, off at first",
};

const typeOf = (field: LeadFormField): string =>
  field.control === "buttons"
    ? `${isMultiple(field) ? "Choice, checkboxes" : "Choice, one answer"}, shown as cards`
    : FIELD_TYPE[field.control];

const quoted = (text: string): string => `"${text}"`;
const cell = (text: string): string => text.replaceAll("|", "\\|").replaceAll("\n", " ");
const table = (head: string[], rows: string[][]): string[] =>
  rows.length === 0
    ? []
    : [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`);

function optionLabel(form: LeadForm, id: string, code: string): string {
  const field = form.fields.find((candidate) => candidate.id === id);
  return field?.options?.find((option) => option.code === code)?.label ?? code;
}

const labelOf = (form: LeadForm, id: string): string =>
  form.fields.find((field) => field.id === id)?.label ?? id;

/** When a question is asked, in words; undefined when always. */
export function conditionOf(form: LeadForm, field: LeadFormField): string | undefined {
  const parts = [
    ...(field.under ? [`${quoted(labelOf(form, field.under))} is Yes`] : []),
    ...(field.show_if
      ? [
          `${quoted(labelOf(form, field.show_if.field))} is ${quoted(optionLabel(form, field.show_if.field, field.show_if.equals))}`,
        ]
      : []),
  ];
  return parts.length > 0 ? parts.join(" and ") : undefined;
}

function detailOf(field: LeadFormField): string {
  if (field.options) return field.options.map((option) => option.label).join("; ");
  if (field.control === "upload" && field.accept && field.count) {
    const { min, max } = field.count;
    return `${field.accept.join(", ")}; ${min > 0 ? `at least ${min}, ` : ""}up to ${max} ${max === 1 ? "file" : "files"}`;
  }
  const pattern = patternOf(field);
  return pattern ? `must match ${pattern}` : "";
}

const hiddenOf = (form: LeadForm, path: LeadFormPath) =>
  (form.hidden_fields ?? []).filter((hidden) => (hidden.path ?? path.code) === path.code);

/** The request for the provider's form generator. One question a line, nothing left to choose. */
export function setupPrompt(form: LeadForm, path: LeadFormPath): string {
  const lines = fieldsOf(form, path.code).map((field, index) => {
    const condition = conditionOf(form, field);
    const detail = detailOf(field);
    return [
      `${index + 1}. ${quoted(field.label)}: ${typeOf(field)}, ${field.required ? "required" : "optional"}.`,
      ...(detail ? [`${field.options ? "Choices, exactly" : "Rule"}: ${detail}.`] : []),
      ...(field.other ? ["The choice Other takes the visitor's own words."] : []),
      ...(field.help ? [`Help text: ${quoted(field.help)}.`] : []),
      ...(field.placeholder ? [`Placeholder: ${quoted(field.placeholder)}.`] : []),
      ...(condition ? [`Show only when ${condition}.`] : []),
    ].join(" ");
  });
  return `${[
    `Create a form titled ${quoted(path.heading)}.`,
    ...(path.intro ? [`Show this text under the title: ${quoted(path.intro)}`] : []),
    "Use exactly these questions, labels and choices, in this order, all on one page. Add nothing else, choose no default answer, and add a write-in box only where a question says so.",
    ...lines,
    ...(form.assurance ? [`Show this text above the button: ${quoted(form.assurance)}`] : []),
    `The submit button reads ${quoted(path.submit)}.`,
    ...(form.states.sent ? [`The confirmation message is ${quoted(form.states.sent)}`] : []),
    "Send no email to anyone. Take no payment.",
  ].join("\n")}\n`;
}

function pathSheet(form: LeadForm, path: LeadFormPath, index: number): string[] {
  const fields = fieldsOf(form, path.code);
  const conditional = fields.flatMap((field) => {
    const condition = conditionOf(form, field);
    return condition ? [[field.label, condition]] : [];
  });
  const relabelled = fields.flatMap((field) => {
    if (!field.label_by) return [];
    const { field: source, ...labels } = field.label_by;
    return Object.entries(labels).map(([code, label]) => [
      field.label,
      `${quoted(labelOf(form, source as string))} is ${quoted(optionLabel(form, source as string, code))}`,
      label,
    ]);
  });
  const section = (title: string, lines: string[]) =>
    lines.length > 0 ? [`### ${title}`, "", ...lines, ""] : [];
  return [
    `## Form ${index + 1}: ${path.heading}`,
    "",
    `For visitors who choose ${quoted(path.label)}. Request for the generator: \`${path.code}.prompt.txt\`.`,
    "",
    ...section(
      "Questions, in this order",
      table(
        ["#", "Label", "Type", "Required", "Choices or rule", "Name"],
        fields.map((field, position) => [
          String(position + 1),
          field.label,
          typeOf(field),
          field.required ? "Yes" : "No",
          detailOf(field),
          field.cognito_name,
        ]),
      ),
    ),
    ...section(
      "Help texts and placeholders",
      table(
        ["Label", "Help text", "Placeholder"],
        fields
          .filter((field) => field.help || field.placeholder)
          .map((field) => [field.label, field.help ?? "", field.placeholder ?? ""]),
      ),
    ),
    ...section("Shown only when", table(["Label", "Show when"], conditional)),
    ...section("Label that follows an answer", table(["Label", "When", "It reads"], relabelled)),
    ...section(
      "Hidden fields",
      table(
        ["Name", "Purpose", "Value"],
        hiddenOf(form, path).map((hidden) => [hidden.cognito_name, hidden.purpose, hidden.value]),
      ),
    ),
    ...section(
      "Words",
      table(
        ["Where", "Text"],
        [
          ["Title", path.heading],
          ...(path.intro ? [["Under the title", path.intro]] : []),
          ...(form.assurance ? [["Above the button", form.assurance]] : []),
          ["Button text", path.submit],
          ["Action name", path.cognito_action],
          ["Confirmation", form.states.sent ?? ""],
        ],
      ),
    ),
  ];
}

/** The whole sheet: what to do once, then one part for each path. */
export function setupSheet(form: LeadForm): string {
  const paths = form.paths.options;
  return `${[
    `# Forms for ${form.client_id}`,
    "",
    `Written from the lead form file, version ${form.schema_version}. Change the file and write this again; do not edit it here.`,
    "",
    `Make ${paths.length} forms, one for each kind of visitor.`,
    "",
    "## Make them",
    "",
    "1. **Is there a form with nearly the same questions in this account?** Copy it (form menu, Copy) and change what differs from the sheet below: inside one account Cognito copies all form settings. For another account use Settings, Share As Template; the email addresses are cleared on the way.",
    "2. **Otherwise** give the text of each `.prompt.txt` file to the form generator.",
    "3. Check each form against its sheet below.",
    "",
    "## Check on each form",
    "",
    "The generator has missed these before:",
    "",
    "- [ ] Drop downs are drop downs, and cards are cards. It tends to make radio buttons and checkboxes.",
    "- [ ] No choice was added, and no write-in box that the request does not ask for.",
    "- [ ] Every rule holds, such as the ZIP code format. It tends to accept any text.",
    "- [ ] Every condition under **Shown only when** is set, and a hidden question is not required.",
    "- [ ] The action keeps its **Action name**; only the **Button text** is what visitors read.",
    "- [ ] No automatic email goes to the visitor. It may add one on its own. The notification goes to the client.",
    "- [ ] Names, where a program reads the answers: turn on Customize JSON names and set the **Name** column.",
    "- [ ] The public link is open, and has no closing date the client did not ask for.",
    "",
    "Colours, corners and height need nothing at the provider when the site sets `match_site_style: true`.",
    "",
    "## Connect them to the site",
    "",
    "Each form's Publish page has an iframe code. Put its address in the DomainSpec, then build:",
    "",
    "```yaml",
    "seo_contract:",
    "  contact_form:",
    "    provider: cognito_forms",
    "    lead_form: <path of the lead form file>",
    "    match_site_style: true",
    "    embed_urls:",
    ...paths.map((path) => `      ${path.code}: https://www.cognitoforms.com/f/<key>/<number>`),
    "```",
    "",
    "Until both addresses are there, the contact page shows the paths and says how to reach the client.",
    "",
    ...paths.flatMap((path, index) => pathSheet(form, path, index)),
  ]
    .join("\n")
    .trimEnd()}\n`;
}
