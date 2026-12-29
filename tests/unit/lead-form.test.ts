// L9_META: layer=test, role=lead_form_contract, status=active, version=1.0.0
//
// The lead form file a client names (website-bot.lead-form/v1): what is refused, what the contact page
// takes from it, and what the setup sheet and the review page say. Only the neutral starter is used.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import type { BuildContext, ContactFormSpec, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import { leadCaptureDocument } from "../../src/realization/leadCapture.js";
import {
  contactFormOf,
  fieldsOf,
  type LeadForm,
  leadFormProblems,
  readLeadForm,
  withLeadForm,
} from "../../src/realization/leadForm.js";
import { leadFormPreview } from "../../src/realization/leadFormPreview.js";
import { setupPrompt, setupSheet } from "../../src/realization/leadFormSetup.js";
import { LeadEndpointVerificationStage } from "../../src/stages/LeadEndpointVerificationStage.js";

const STARTER = "examples/lead-form/lead-form.yaml";
const EMBED = "https://www.cognitoforms.com/f/ExamplePublicKey12";
const starter = (): LeadForm => parse(readFileSync(STARTER, "utf8")) as LeadForm;

/** The problems of the starter after one change. */
function after(change: (form: LeadForm) => void): string[] {
  const form = starter();
  change(form);
  return leadFormProblems(form);
}
function field(form: LeadForm, id: string) {
  const found = form.fields.find((candidate) => candidate.id === id);
  assert.ok(found, id);
  return found;
}

test("the starter is a valid lead form, uses every control, and names no client", () => {
  assert.deepEqual(leadFormProblems(starter()), []);
  const controls = new Set(starter().fields.map(({ control }) => control));
  assert.deepEqual(
    [...controls].sort(),
    ["buttons", "email", "radio", "select", "tel", "text", "textarea", "toggle", "upload"].sort(),
  );
  assert.equal(starter().client_id, "example_com");
});

test("a file that contradicts itself is refused, and the refusal names the place", () => {
  const cases: [RegExp, (form: LeadForm) => void][] = [
    [
      /lead_form\.fields\[1\]\.lable is not allowed/,
      (f) => Object.assign(f.fields[1] ?? {}, { lable: "x" }),
    ],
    [
      /fields\.project_type: sellers is not a path/,
      (f) => {
        field(f, "project_type").path = "sellers";
      },
    ],
    [
      /fields\.plan_file: show_if asks for maybe/,
      (f) => {
        field(f, "plan_file").show_if = { field: "has_plan", equals: "maybe" };
      },
    ],
    [
      /fields\.has_plan: show_if names plan_file, which is not a field before it/,
      (f) => {
        field(f, "has_plan").show_if = { field: "plan_file", equals: "yes" };
      },
    ],
    [
      /fields\.services: show_if names has_plan, which another path asks/,
      (f) => {
        field(f, "services").show_if = { field: "has_plan", equals: "yes" };
      },
    ],
    [
      /fields\.notes: under names site_zip, no toggle/,
      (f) => {
        field(f, "notes").under = "site_zip";
      },
    ],
    [
      /fields\.size: label_by gives weekly, no option of schedule/,
      (f) => {
        field(f, "size").label_by = { field: "schedule", weekly: "Each week" };
      },
    ],
    [
      /fields\.services: a choice needs options/,
      (f) => {
        delete field(f, "services").options;
      },
    ],
    [
      /fields\.site_zip: its pattern is not a regular expression/,
      (f) => {
        field(f, "site_zip").validation = { pattern: "[" };
      },
    ],
    [
      /fields\.project_photos: required and count\.min disagree/,
      (f) => {
        field(f, "project_photos").count = { min: 0, max: 6 };
      },
    ],
    [
      /fields: size is given twice/,
      (f) => {
        field(f, "site_zip").id = "size";
      },
    ],
    [
      /paths\.start_project: cognito_name WorkSize is given twice/,
      (f) => {
        field(f, "site_zip").cognito_name = "WorkSize";
      },
    ],
    [
      /paths: two open at #same/,
      (f) => {
        f.provider_forms = {
          start_project: { path_id: "same" },
          become_partner: { path_id: "same" },
        };
      },
    ],
    [
      /paths: #quote cannot be a fragment/,
      (f) => {
        f.provider_forms = { start_project: { path_id: "quote" } };
      },
    ],
  ];
  for (const [expected, change] of cases) assert.match(after(change).join("; "), expected);
  assert.throws(() => readLeadForm("../outside.yaml"), /outside the repository/);
  assert.throws(() => readLeadForm("inputs/absent.yaml"), /lead form inputs\/absent\.yaml/);
});

test("the same name may stand on both sides, since each side is a form of its own", () => {
  assert.deepEqual(
    after((form) => {
      field(form, "company_name").cognito_name = "SiteZip";
    }),
    [],
  );
});

function spec(contact_form: object): DomainSpec {
  const base = parse(readFileSync("fixtures/ci-test-spec.yaml", "utf8")) as DomainSpec;
  return {
    ...base,
    client_id: "example_com",
    conversion_authority: {
      primary_action: "Start a project",
      secondary_actions: ["Call us"],
      cta_library: ["Start a project"],
    },
    seo_contract: {
      ...base.seo_contract,
      contact_route: "/contact",
      contact_email: "hello@example.com",
      contact_form: contact_form as ContactFormSpec,
    },
  };
}
const named = (more: object = {}) => ({ provider: "cognito_forms", lead_form: STARTER, ...more });
const both = { start_project: `${EMBED}/1`, become_partner: `${EMBED}/2` };

/** What a run publishes for the contact page. The provider's answer is a stub; nothing is sent. */
async function published(given: DomainSpec) {
  const domainSpec = {
    ...given,
    seo_contract: { ...given.seo_contract, lead_form_action: undefined },
  };
  const ctx = {
    buildId: "t",
    clientId: domainSpec.client_id,
    domainSpec,
    dryRun: false,
    evidenceStore: { rootDir: "memory://t" },
  } as unknown as BuildContext;
  const answer = async () =>
    new Response("<html><title>Form</title><form></form></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  await new LeadEndpointVerificationStage(answer as never, () => new Date(0)).run(ctx);
  return leadCaptureDocument(ctx);
}

test("a DomainSpec that names the file publishes what the same paths written by hand publish", async () => {
  const byHand = {
    provider: "cognito_forms",
    unbound_note: starter().states.unbound,
    paths: starter().paths.options.map(({ code, label, heading, intro }) => ({
      id: code.replaceAll("_", "-"),
      label,
      heading,
      intro,
    })),
  };
  const pending = await published(withLeadForm(spec(named())));
  assert.deepEqual(pending, await published(spec(byHand)));
  assert.equal(pending.pending_inquiry?.paths[1]?.heading, "Partner with us");
  assert.equal(pending.primary_action?.href, "/contact#start-project");

  const connected = await published(withLeadForm(spec(named({ embed_urls: both }))));
  const paths = byHand.paths.map((path, index) => ({
    ...path,
    embed_url: `${EMBED}/${index + 1}`,
  }));
  assert.deepEqual(connected, await published(spec({ ...byHand, paths })));
  assert.deepEqual(
    connected.contact_action?.paths?.map(({ id, embedUrl }) => [id, embedUrl]),
    [
      ["start-project", `${EMBED}/1`],
      ["become-partner", `${EMBED}/2`],
    ],
  );
});

test("a spec that names no file is left as it is", () => {
  const plain = spec({ provider: "cognito_forms", embed_url: `${EMBED}/1` });
  assert.equal(withLeadForm(plain), plain);
});

test("the file has to be this client's, and an address is given for every side or none", () => {
  assert.throws(
    () => withLeadForm({ ...spec(named()), client_id: "other_com" }),
    /client_id is example_com/,
  );
  const contact = (more: object) => contactFormOf(starter(), named(more) as ContactFormSpec);
  assert.throws(
    () => contact({ embed_urls: { start_project: `${EMBED}/1` } }),
    /no address for become_partner/,
  );
  assert.throws(() => contact({ embed_urls: { ...both, sellers: `${EMBED}/3` } }), /names sellers/);
  const quiet = starter();
  delete quiet.states.unbound;
  assert.throws(() => contactFormOf(quiet, named() as ContactFormSpec), /states\.unbound/);
  const recorded = starter();
  recorded.provider_forms = { start_project: { path_id: "project" } };
  assert.equal(contactFormOf(recorded, named() as ContactFormSpec).paths?.[0]?.id, "project");
});

test("the DomainSpec check refuses a file named wrongly or paths given twice", () => {
  const problems = (form: object): string => {
    try {
      validateDomainSpec(spec(form), "spec.yaml");
      return "";
    } catch (error) {
      return String(error);
    }
  };
  assert.equal(problems(named({ embed_urls: both })), "");
  assert.match(problems(named({ lead_form: "../x.yaml" })), /must be the path of a YAML file/);
  assert.match(problems(named({ paths: [] })), /leave paths and embed_url out/);
  assert.match(
    problems(named({ embed_urls: { start_project: "https://example.com" } })),
    /embed_urls\.start_project/,
  );
});

test("the setup sheet and the requests carry every question, condition and word of the file", () => {
  const form = starter();
  const sheet = setupSheet(form);
  for (const path of form.paths.options) {
    const request = setupPrompt(form, path);
    for (const text of [path.heading, path.submit, String(path.intro)])
      assert.ok(sheet.includes(text) && request.includes(text), text);
    for (const asked of fieldsOf(form, path.code)) {
      assert.ok(request.includes(`"${asked.label}"`), asked.label);
      assert.ok(sheet.includes(asked.cognito_name), asked.cognito_name);
      for (const option of asked.options ?? []) assert.ok(request.includes(option.label));
    }
  }
  assert.match(sheet, /\| Upload the plan \| "Is there a written plan\?" is "Yes" \|/);
  assert.match(sheet, /\| Size of the work \| .*"Every month" \| Size of the work each month \|/);
  const partner = form.paths.options[1];
  assert.ok(partner);
  assert.doesNotMatch(setupPrompt(form, partner), /Photos of the site/);
});

test("the review page marks an optional question once", () => {
  const form = starter();
  const marks = () => leadFormPreview(form).match(/optional/gi)?.length;
  const before = marks();
  field(form, "plan_file").label = "Upload the plan (optional)";
  assert.equal(marks(), (before ?? 0) - 1, "the label's own word takes the place of the mark");
});

test("the review page holds the file's words as text and loads nothing", () => {
  const form = starter();
  field(form, "company_name").label = "<script>alert(1)</script>";
  form.states.sent = "</script><b>x</b>";
  const html = leadFormPreview(form);
  assert.equal(html.match(/<script/g)?.length, 2, "its own data and its own script");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.doesNotMatch(html, /(?:src|href|action)=/);
  const work = mkdtempSync(join(tmpdir(), "lead-form-"));
  try {
    copyFileSync(STARTER, join(work, "lead-form.yaml"));
    assert.equal(readLeadForm("lead-form.yaml", work).client_id, "example_com");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
