// L9_META: layer=test, role=c11_lead_capture_input, status=active, version=1.0.0
//
// Campaign 11 M4 (R-02, R-25, M5-WIT-G04): the lead form action and the primary call to action
// reach a compiler-realized site only as values the run verified. These tests cover the
// derivation (src/realization/leadCapture.ts), the committed documents, and the shell templates
// that render them.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { committedLeadCapture, leadCaptureText } from "../../scripts/generate-lead-capture.js";
import type {
  BuildContext,
  ContactActionVerification,
  LeadCaptureVerification,
} from "../../src/pipeline/BuildContext.js";
import { leadCaptureDocument } from "../../src/realization/leadCapture.js";
import { compilerSiteConfig } from "../../src/realization/siteConfig.js";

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

const EMBED = "https://www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/9";
const EMAIL = "hello@lead-test.example";
const emailCheck = (status: "verified" | "failed") => ({
  checks: [{ subject: "email", status, reason: "" }] as ContactActionVerification["checks"],
});

test("a verified embedded form is carried whole, with the email beside it, and the label leads to it", () => {
  const contact: Partial<ContactActionVerification> = {
    status: "verified",
    kind: "embedded_form",
    route: "/contact",
    provider: "cognito_forms",
    embedUrl: EMBED,
    email: EMAIL,
    ...emailCheck("verified"),
  };
  const input = evidence({
    label: "Get a quote",
    contactRoute: "/contact",
    contactEmail: EMAIL,
    contact,
  });
  Object.assign(input.domainSpec.seo_contract ?? {}, {
    contact_form: { provider: "cognito_forms", embed_url: EMBED },
  });
  const doc = leadCaptureDocument(input);
  assert.deepEqual(doc.contact_action, {
    kind: "embedded_form",
    route: "/contact",
    provider: "cognito_forms",
    embedUrl: EMBED,
    email: EMAIL,
  });
  assert.deepEqual(doc.email_action, { label: EMAIL, href: `mailto:${EMAIL}` });
  assert.deepEqual(doc.primary_action, { label: "Get a quote", href: "/contact#quote" });
  assert.equal(doc.form_action, null, "an embed is never reported as this site's own form");

  // Evidence for another address than the spec now carries verifies nothing.
  Object.assign(input.domainSpec.seo_contract ?? {}, {
    contact_form: { provider: "cognito_forms", embed_url: EMBED.replace(/9$/, "10") },
  });
  assert.equal(leadCaptureDocument(input).contact_action, null);
});

test("an email ships only when this build checked that exact address", () => {
  const doc = (contact?: Partial<ContactActionVerification>) =>
    leadCaptureDocument(evidence({ contactEmail: EMAIL, contact })).email_action;
  assert.equal(doc(), null, "a spec value alone is not evidence");
  assert.equal(doc({ status: "failed", kind: "none", ...emailCheck("failed") }), null);
  assert.equal(
    doc({ status: "verified", email: "old@x.example", ...emailCheck("verified") }),
    null,
  );
  // No contact route: the contact action failed, but the address itself was checked and passed.
  assert.ok(doc({ status: "failed", kind: "none", ...emailCheck("verified") }));
});

test("the site config reports a live form only for the verified action, on a route that carries it", () => {
  const config = (overrides: Parameters<typeof evidence>[0], routes?: unknown[]) => {
    const input = evidence(overrides);
    Object.assign(input.domainSpec, { business_name: "Lead Test", vertical: "x" });
    Object.assign(input.domainSpec.seo_contract ?? {}, { site_url: "https://lead-test.example" });
    if (routes) Object.assign(input.domainSpec, { routes });
    return compilerSiteConfig(input as BuildContext, []).leadFormAction;
  };
  const verified = { formAction: ACTION, verifiedAction: ACTION };
  assert.equal(config(verified), ACTION);
  assert.equal(config({ formAction: ACTION }), "", "an unverified action is no live form");
  assert.equal(config({ formAction: ACTION, verifiedAction: `${ACTION}x` }), "");
  assert.equal(config(verified, [{ slug: "/", title: "Home", components: ["hero"] }]), "");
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
  assert.match(presentation, /const action = leadCapture\.primary_action;/);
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

/** The shell's own presentation module, over a committed site's data with another lead capture. */
function shellWith(lead: Partial<ReturnType<typeof leadCaptureDocument>>): {
  primaryAction(path: string): { label: string; href: string } | null;
  secondaryAction(
    sections: { cta?: { label: string; action: string } }[],
    path: string,
  ): { label: string; href: string } | null;
} {
  const dir = mkdtempSync(join(tmpdir(), "c11-lead-shell-"));
  try {
    const site = "realized/sce-gdr-02/quantumaipartners_com.v1";
    for (const path of [
      "src/data/site.ts",
      "src/lib/siteConfig.ts",
      "src/lib/tones.ts",
      "src/lib/presentation.ts",
    ]) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      const source = read(`${site}/${path}`);
      const line = /^export const leadCapture: LeadCapture = (.*);$/m;
      const given = line.exec(source)?.[1];
      writeFileSync(
        join(dir, path),
        given
          ? source.replace(
              line,
              () =>
                `export const leadCapture: LeadCapture = ${JSON.stringify({ ...JSON.parse(given), ...lead })};`,
            )
          : source,
      );
    }
    return createRequire(join(dir, "shell.cjs"))("./src/lib/presentation.ts");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("on the page it leads to, the primary action goes to the form, else the email, else the phone", () => {
  const label = "Talk to us";
  const email_action = { label: EMAIL, href: `mailto:${EMAIL}` };
  const phone_action = { label: "Call (919) 555-0100", href: "tel:9195550100" };
  const contact_action = { kind: "email" as const, route: "/contact", email: EMAIL };
  const none = { form_action: null, form_route: null };
  const to = (href: string) => ({ label, href });

  const byEmail = shellWith({
    ...none,
    contact_action,
    email_action,
    phone_action,
    primary_action: to("/contact"),
  });
  assert.deepEqual(byEmail.primaryAction("/"), to("/contact"));
  assert.deepEqual(byEmail.primaryAction("/contact"), to(`mailto:${EMAIL}`));
  assert.deepEqual(byEmail.primaryAction("/contact/"), to(`mailto:${EMAIL}`));

  const byPhone = shellWith({
    ...none,
    contact_action,
    email_action: null,
    phone_action,
    primary_action: to("/contact"),
  });
  assert.deepEqual(byPhone.primaryAction("/contact"), to("tel:9195550100"));

  // A verified form is a part of the page, so the link to it stands as it is.
  const embedded = {
    kind: "embedded_form" as const,
    route: "/contact",
    provider: "cognito_forms",
    embedUrl: EMBED,
  };
  for (const form of [
    { form_action: ACTION, form_route: "/contact", contact_action: null },
    { ...none, contact_action: embedded },
  ]) {
    const shell = shellWith({
      ...form,
      email_action,
      phone_action,
      primary_action: to("/contact#quote"),
    } as Parameters<typeof shellWith>[0]);
    assert.deepEqual(shell.primaryAction("/contact"), to("/contact#quote"));
  }
  const unanchored = shellWith({
    ...none,
    contact_action: embedded as never,
    email_action,
    phone_action,
    primary_action: to("/contact"),
  });
  assert.deepEqual(unanchored.primaryAction("/contact"), to("/contact#quote"));

  // Nothing verified to offer: no action, never an invented address.
  const nothing = shellWith({
    ...none,
    contact_action: null,
    email_action: null,
    phone_action: null,
    primary_action: to("/contact"),
  });
  assert.equal(nothing.primaryAction("/contact"), null);

  // A link is read as a browser reads it, with the site's own address (quantumaipartners.com here).
  const cta = (action: string, shell = byEmail) =>
    shell.secondaryAction([{ cta: { label: "Start", action } }], "/contact");
  for (const action of [
    "./",
    "#",
    "?src=cta",
    "/contact/?src=cta",
    "#missing",
    "/contact#quote",
    "https://www.quantumaipartners.com/contact",
    "https://quantumaipartners.com/contact/#",
    "/contact//",
    "/contact.html",
    "/contact/index.html",
    "javascript:void(0)",
  ])
    assert.equal(cta(action), null, action);
  for (const action of [
    "/",
    "/contact#main",
    "/contact/team",
    "/contacts.html",
    "/index.html",
    "https://elsewhere.test/contact",
  ])
    assert.deepEqual(cta(action), { label: "Start", href: action });
  assert.deepEqual(cta("/contact#quote", unanchored), { label: "Start", href: "/contact#quote" });
  const unformed = shellWith({
    ...none,
    contact_action,
    email_action,
    phone_action,
    primary_action: to("/contact#quote"),
  });
  assert.deepEqual(unformed.primaryAction("/contact"), to(`mailto:${EMAIL}`), "no form to go to");

  const own = [{ cta: { label: "Start", action: "/contact" } }];
  assert.equal(byEmail.secondaryAction(own, "/contact"), null, "no link to its own page either");
  assert.deepEqual(byEmail.secondaryAction(own, "/"), { label: "Start", href: "/contact" });
});
