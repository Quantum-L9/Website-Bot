// L9_META: layer=test, role=c11_lead_capture_input, status=active, version=1.0.0
//
// Campaign 11 M4 (R-02, R-25, M5-WIT-G04): the lead form action and the primary call to action
// reach a compiler-realized site only as values the run verified. These tests cover the
// derivation (src/realization/leadCapture.ts), the committed documents, and the shell templates
// that render them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { committedLeadCapture, leadCaptureText } from "../../scripts/generate-lead-capture.js";
import type {
  BuildContext,
  ContactActionVerification,
  LeadCaptureVerification,
} from "../../src/pipeline/BuildContext.js";
import { leadCaptureDocument } from "../../src/realization/leadCapture.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const ACTION = "https://forms.example/f/abc";

type Evidence = Parameters<typeof leadCaptureDocument>[0];

function evidence(overrides: {
  label?: string;
  phone?: string;
  formAction?: string;
  verifiedAction?: string;
  contact?: Partial<ContactActionVerification>;
  contactRoute?: string;
  contactEmail?: string;
}): Evidence {
  return {
    clientId: "lead-test",
    domainSpec: {
      client_id: "lead-test",
      routes: [
        { slug: "/", title: "Home", components: ["hero"] },
        { slug: "/contact", title: "Contact", components: ["contact-form"] },
      ],
      seo_contract: {
        ...(overrides.phone ? { phone: overrides.phone } : {}),
        ...(overrides.formAction ? { lead_form_action: overrides.formAction } : {}),
        ...(overrides.contactRoute ? { contact_route: overrides.contactRoute } : {}),
        ...(overrides.contactEmail ? { contact_email: overrides.contactEmail } : {}),
      },
      ...(overrides.label ? { conversion_authority: { primary_action: overrides.label } } : {}),
    } as unknown as BuildContext["domainSpec"],
    leadCaptureVerification: overrides.verifiedAction
      ? ({ status: "verified", endpoint: overrides.verifiedAction } as LeadCaptureVerification)
      : undefined,
    contactActionVerification: overrides.contact as ContactActionVerification | undefined,
    sourceSiteManifest: undefined,
  };
}

test("a verified form action and the operator's label make the form and its primary action", () => {
  const doc = leadCaptureDocument(
    evidence({ label: "Get a quote", formAction: ACTION, verifiedAction: ACTION }),
  );
  assert.equal(doc.form_action, ACTION);
  assert.equal(doc.form_route, "/contact");
  assert.deepEqual(doc.primary_action, { label: "Get a quote", href: "/contact#quote" });
});

test("an unverified, failed or different form action never ships", () => {
  const unverified = leadCaptureDocument(evidence({ label: "Get a quote", formAction: ACTION }));
  assert.equal(unverified.form_action, null);
  assert.equal(unverified.primary_action, null, "a label alone makes no link");
  const other = leadCaptureDocument(
    evidence({
      label: "Get a quote",
      formAction: ACTION,
      verifiedAction: "https://forms.example/f/other",
    }),
  );
  assert.equal(other.form_action, null, "evidence for another action verifies nothing");
});

test("with no verified form, a verified contact action carries the operator's label", () => {
  const doc = leadCaptureDocument(
    evidence({
      label: "Talk to us",
      contactRoute: "/contact",
      contactEmail: "hello@lead-test.example",
      contact: {
        status: "verified",
        kind: "email",
        route: "/contact",
        email: "hello@lead-test.example",
      },
    }),
  );
  assert.equal(doc.form_action, null);
  assert.deepEqual(doc.primary_action, { label: "Talk to us", href: "/contact" });
});

test("with nothing verified the primary action is the business's own phone, or none", () => {
  const phone = leadCaptureDocument(evidence({ label: "Get a quote", phone: "(919) 555-0100" }));
  assert.deepEqual(phone.primary_action, { label: "Call (919) 555-0100", href: "tel:9195550100" });
  assert.deepEqual(phone.phone_action, phone.primary_action);
  const none = leadCaptureDocument(evidence({ label: "Get a quote", phone: "12" }));
  assert.equal(none.primary_action, null);
  assert.equal(none.phone_action, null);
});

test("the committed lead-capture documents are what the generator writes, and carry no form action", async () => {
  for (const client of ["quantumaipartners_com", "replay-plumbing"]) {
    const doc = await committedLeadCapture(join(ROOT, `semantic/${client}.semantic-spec.yaml`));
    assert.equal(read(`semantic/sce-gdr-02/${client}.lead-capture.json`), leadCaptureText(doc));
    assert.equal(doc.form_action, null, `${client}: a committed document never posts anywhere`);
  }
});

test("every committed request binds its client's lead-capture input into the site data", () => {
  for (const [request, client] of [
    ["quantumaipartners_com.v1", "quantumaipartners_com"],
    ["quantumaipartners_com.v2", "quantumaipartners_com"],
    ["replay-plumbing.v1", "replay-plumbing"],
  ] as const) {
    const parsed = parse(read(`semantic/sce-gdr-02/${request}.compile-request.yaml`)) as {
      semantic_inputs: { ref: string; path: string }[];
      outputs: { id: string; values?: Record<string, { $select?: { source?: string } }> }[];
    };
    const input = parsed.semantic_inputs.find((entry) =>
      entry.ref.startsWith("website-bot.lead-capture/"),
    );
    assert.equal(input?.ref, `website-bot.lead-capture/${client}`, request);
    assert.equal(input?.path, `semantic/sce-gdr-02/${client}.lead-capture.json`);
    const site = parsed.outputs.find((output) => output.id === "src/data/site.ts");
    assert.equal(site?.values?.lead_capture?.$select?.source, input?.ref);
  }
});

test("the shell renders a live form only from the lead-capture input, and the spec cannot place or bind it", () => {
  const form = read("templates/sce-gdr-02/src/components/LeadForm.astro.template");
  assert.match(form, /const action = leadCapture\.form_action;/);
  assert.match(form, /\{action \? \(\s*<form method="post" action=\{action\} data-lead-form>/);
  assert.doesNotMatch(form, /https?:\/\//, "no endpoint is written in the template");
  const section = read("templates/sce-gdr-02/src/components/Section.astro.template");
  assert.match(section, /semantics\.intent === "contact" && route === leadFormRoute\(\)/);
  const presentation = read("templates/sce-gdr-02/src/lib/presentation.ts.template");
  assert.match(presentation, /return leadCapture\.primary_action;/);
  assert.doesNotMatch(
    presentation,
    /conversion_authority\?\.primary_action/,
    "a DomainSpec label no longer makes a link without the run's evidence",
  );
  const schema = JSON.parse(read("schemas/presentation-spec.schema.json")) as {
    $defs: { section: { properties: Record<string, unknown> } };
  };
  assert.ok(!("form" in schema.$defs.section.properties), "the lead form is trusted shell");
});
