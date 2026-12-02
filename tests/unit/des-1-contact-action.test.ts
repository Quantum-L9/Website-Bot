// L9_META: layer=test, role=contact_action_contract, status=active, version=1.0.0
//
// DES-1 (operator decision D15): the contact route renders a verified contact
// action, a provider-hosted Cognito Forms embed or else the contact email, and
// the primary CTA leads there. Shape checks only; nothing is sent to the
// provider or the mailbox. A malformed or unconfigured value renders nothing.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { verifiedBusinessFactsFromSpec } from "../../src/intelligence/verified-business-facts.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import {
  cognitoFormsEmbedProblem,
  contactActionDigest,
  contactEmailProblem,
  LeadEndpointVerificationStage,
  verifiedContactAction,
} from "../../src/stages/LeadEndpointVerificationStage.js";
import { SiteAssemblerStage } from "../../src/stages/SiteAssemblerStage.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const EMBED = "https://www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/9";
const EMAIL = "ib@quantumaipartners.com";
const LABEL = "Get AI Here";
const NOW = () => new Date("2026-12-01T00:00:00.000Z");
const ROUTES: DomainSpec["routes"] = [
  { slug: "/", title: "Home", components: ["hero", "cta"] },
  {
    slug: "/contact",
    title: "Start the Conversation",
    components: ["hero", "contact_availability"],
  },
];

/** A fetch that fails the test if anything is sent anywhere. */
const noNetwork = async (): Promise<Response> => {
  throw new Error("contact-action verification must not touch the network");
};

function context(contract: Record<string, unknown>, primary: string | undefined = LABEL) {
  const ctx = fixtureContext({
    routes: ROUTES,
    seo_contract: { site_url: "ci-test.example.com", ...contract },
    ...(primary
      ? {
          conversion_authority: {
            primary_action: primary,
            secondary_actions: [],
            cta_library: [primary],
          },
        }
      : {}),
  } as Partial<DomainSpec>);
  for (const route of ctx.domainSpec.routes)
    for (const component of route.components)
      ctx.generatedContent.set(`${route.slug}:${component}`, `${route.title} ${component} copy.`);
  return ctx;
}

async function verify(ctx: BuildContext) {
  await new LeadEndpointVerificationStage(noNetwork, NOW).run(ctx);
  return ctx.contactActionVerification;
}

void test("Cognito Forms embed addresses: only the provider's /f/<key>/<n> HTTPS form passes", () => {
  assert.equal(cognitoFormsEmbedProblem(EMBED), undefined);
  assert.equal(
    cognitoFormsEmbedProblem("https://cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/12/"),
    undefined,
  );
  for (const bad of [
    "http://www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/9",
    "https://www.cognitoforms.com.evil.example/f/XahKK9dVBE6JTM2z_XX_RA/9",
    "https://evil.example/f/XahKK9dVBE6JTM2z_XX_RA/9",
    "https://www.cognitoforms.com/QuantumAIPartners/Contact",
    "https://www.cognitoforms.com/f/short/9",
    "https://www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/0",
    "https://www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/9?entry=1",
    "https://user:pw@www.cognitoforms.com/f/XahKK9dVBE6JTM2z_XX_RA/9",
    "https://www.cognitoforms.com:8443/f/XahKK9dVBE6JTM2z_XX_RA/9",
    "not a url",
  ])
    assert.ok(cognitoFormsEmbedProblem(bad), `accepted ${bad}`);
});

void test("contact emails: RFC-shaped dot-atom@domain only", () => {
  assert.equal(contactEmailProblem(EMAIL), undefined);
  assert.equal(contactEmailProblem("first.last+leads@mail.example.co.uk"), undefined);
  for (const bad of [
    "",
    "ib@",
    "@quantumaipartners.com",
    "ib@localhost",
    "ib@quantumaipartners.c0m",
    "i..b@quantumaipartners.com",
    ".ib@quantumaipartners.com",
    "ib @quantumaipartners.com",
    " ib@quantumaipartners.com",
    "ib@-quantum.com",
    '"ib"@quantumaipartners.com',
    `${"a".repeat(65)}@example.com`,
  ])
    assert.ok(contactEmailProblem(bad), `accepted ${JSON.stringify(bad)}`);
});

void test("a verified embed is the contact action and keeps the email beside it", async () => {
  const ctx = context({
    contact_email: EMAIL,
    contact_route: "/contact",
    contact_form: { provider: "cognito_forms", embed_url: EMBED },
  });
  try {
    const verification = await verify(ctx);
    assert.equal(verification?.status, "verified");
    assert.equal(verification?.kind, "embedded_form");
    assert.equal(verification?.embedUrl, EMBED);
    assert.equal(verification?.email, EMAIL);
    const { digest, ...body } = verification ?? ({} as never);
    assert.equal(digest, contactActionDigest(body));
    assert.deepEqual(verifiedContactAction(ctx), {
      kind: "embedded_form",
      route: "/contact",
      provider: "cognito_forms",
      embedUrl: EMBED,
      email: EMAIL,
    });
    const evidence = JSON.parse(
      readFileSync(join(ctx.evidenceStore.rootDir, "contact-action-verification.json"), "utf-8"),
    );
    assert.equal(evidence.digest, digest);
  } finally {
    cleanupContext(ctx);
  }
});

void test("without the form's embed address the email is the contact action", async () => {
  const ctx = context({
    contact_email: EMAIL,
    contact_route: "/contact",
    contact_form: { provider: "cognito_forms" },
  });
  try {
    const verification = await verify(ctx);
    assert.equal(verification?.kind, "email");
    assert.equal(
      verification?.checks.find((check) => check.subject === "embedded_form")?.status,
      "not_configured",
    );
    assert.deepEqual(verifiedContactAction(ctx), {
      kind: "email",
      route: "/contact",
      email: EMAIL,
    });
  } finally {
    cleanupContext(ctx);
  }
});

void test("a malformed embed falls back to the email and records the refusal", async () => {
  const ctx = context({
    contact_email: EMAIL,
    contact_route: "/contact",
    contact_form: {
      provider: "cognito_forms",
      embed_url: "https://forms.example.com/f/XahKK9dVBE6JTM2z_XX_RA/9",
    },
  });
  try {
    const verification = await verify(ctx);
    assert.equal(verification?.kind, "email");
    assert.equal(
      verification?.checks.find((check) => check.subject === "embedded_form")?.status,
      "failed",
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("no contact route, or a malformed email alone, verifies no contact action", async () => {
  for (const contract of [
    { contact_email: EMAIL },
    { contact_email: "ib@", contact_route: "/contact" },
    { contact_email: EMAIL, contact_route: "/nowhere" },
  ]) {
    const ctx = context(contract);
    try {
      const verification = await verify(ctx);
      assert.equal(verification?.status, "failed", JSON.stringify(contract));
      assert.equal(verification?.kind, "none");
      assert.equal(verifiedContactAction(ctx), undefined);
    } finally {
      cleanupContext(ctx);
    }
  }
  const ctx = context({});
  try {
    assert.equal((await verify(ctx))?.status, "not_configured");
  } finally {
    cleanupContext(ctx);
  }
});

void test("evidence for a different value than the spec now carries is not used", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await verify(ctx);
    if (ctx.domainSpec.seo_contract)
      ctx.domainSpec.seo_contract.contact_email = "other@example.com";
    assert.equal(verifiedContactAction(ctx), undefined);
  } finally {
    cleanupContext(ctx);
  }
});

async function assembledConfig(ctx: BuildContext): Promise<string> {
  await new SiteAssemblerStage().run(ctx);
  return readFileSync(join(ctx.outputDir, "src/lib/siteConfig.ts"), "utf-8");
}

function emitted(config: string, key: string): unknown {
  const match = new RegExp(`\\n  ${key}: ([\\s\\S]*?) as [^\\n]*,\\n`).exec(config);
  return match ? JSON.parse(match[1] ?? "null") : undefined;
}

void test("the operator's label leads to the contact route when its contact action is verified", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await verify(ctx);
    const config = await assembledConfig(ctx);
    assert.deepEqual(emitted(config, "primaryCta"), { label: LABEL, href: "/contact" });
    assert.deepEqual(emitted(config, "contactAction"), {
      kind: "email",
      route: "/contact",
      email: EMAIL,
    });
    // No lead form was verified, so no form action is rendered.
    assert.equal(emitted(config, "leadFormAction"), "");
    // The contact action renders on the contact route only, after its sections.
    const contactPage = readFileSync(join(ctx.outputDir, "src/pages/contact/index.astro"), "utf-8");
    assert.match(
      contactPage,
      /import ContactAction from '\.\.\/\.\.\/components\/ContactAction\.astro';/,
    );
    assert.ok(
      contactPage.indexOf("<ContactAction />") > contactPage.indexOf("{sections.map("),
      "after the page's own sections",
    );
    const home = readFileSync(join(ctx.outputDir, "src/pages/index.astro"), "utf-8");
    assert.doesNotMatch(home, /ContactAction/);
  } finally {
    cleanupContext(ctx);
  }
});

void test("without contact-action evidence there is no primary CTA and no contact action", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    const config = await assembledConfig(ctx);
    assert.equal(emitted(config, "primaryCta"), null);
    assert.equal(emitted(config, "contactAction"), null);
  } finally {
    cleanupContext(ctx);
  }
});

void test("the spec loader refuses malformed contact values", () => {
  const base = JSON.parse(JSON.stringify(fixtureContext().domainSpec)) as DomainSpec;
  const cleanup = (spec: DomainSpec, contract: Record<string, unknown>) => ({
    ...spec,
    routes: ROUTES,
    seo_contract: { site_url: "ci-test.example.com", ...contract },
  });
  const errors = (contract: Record<string, unknown>) => {
    try {
      validateDomainSpec(cleanup(base, contract), "test.yaml");
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
  assert.equal(
    errors({
      contact_email: EMAIL,
      contact_route: "/contact",
      contact_form: { provider: "cognito_forms", embed_url: EMBED },
    }),
    "",
  );
  assert.match(errors({ contact_email: "ib@" }), /contact_email/);
  assert.match(errors({ contact_route: "/nowhere" }), /contact_route/);
  assert.match(
    errors({ contact_route: "/contact", contact_form: { provider: "typeform" } }),
    /provider/,
  );
  assert.match(
    errors({
      contact_route: "/contact",
      contact_form: { provider: "cognito_forms", embed_url: "https://evil.example/f/x" },
    }),
    /embed_url/,
  );
  assert.match(
    errors({ contact_form: { provider: "cognito_forms" } }),
    /contact_route is required/,
  );
});

void test("templates render the contact action only from siteConfig and never invent one", () => {
  const component = readFileSync("astro_template/src/components/ContactAction.astro", "utf-8");
  assert.match(component, /siteConfig\.contactAction/);
  assert.match(component, /href=\{`mailto:\$\{email\}`\}/);
  assert.doesNotMatch(component, /@[a-z0-9-]+\.[a-z]{2,}/i, "no hard-coded address");
  assert.ok(!component.toLowerCase().includes("cognitoforms"), "no hard-coded form address");
  // The rendered markup (after the frontmatter) offers no booking.
  const markup = component.split("---").slice(2).join("---");
  assert.doesNotMatch(markup, /book|calendar|schedule/i, "no booking claim");
});

void test("the contact email reaches the writer as a verified business fact", () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    const fact = verifiedBusinessFactsFromSpec(ctx.domainSpec).find(
      (candidate) => candidate.fact_id === "fact-contact-email",
    );
    assert.deepEqual(fact, {
      fact_id: "fact-contact-email",
      key: "contact_email",
      value: EMAIL,
      verified: true,
      source_refs: ["domain_spec:seo_contract.contact_email"],
    });
  } finally {
    cleanupContext(ctx);
  }
});

void test("a section CTA to the contact route carries the operator's primary label", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await verify(ctx);
    const stage = new SiteAssemblerStage() as unknown as {
      resolveSectionCta(
        cta: { label: string; action: string },
        routeSlugs: Set<string>,
        primaryActions: Set<string>,
        primaryCta: { label: string; href: string } | null,
        primaryDestinationRoute: string | undefined,
      ): { label: string; href: string } | null;
    };
    const routes = new Set(["/", "/contact"]);
    const primary = { label: LABEL, href: "/contact" };
    assert.deepEqual(
      stage.resolveSectionCta(
        { label: "Start the Conversation", action: "/contact" },
        routes,
        new Set(),
        primary,
        undefined,
      ),
      primary,
    );
    // A fragment on the primary destination is still the primary action
    // (audit AUD2-F11): the model's label never survives on "/contact#quote".
    assert.deepEqual(
      stage.resolveSectionCta(
        { label: "Book a Strategy Call", action: "/contact#quote" },
        routes,
        new Set(),
        primary,
        undefined,
      ),
      primary,
    );
    // Before lead verification the primary destination is the contact route;
    // a route-form CTA to it is the primary action even when the verified CTA
    // falls back to the phone (the contract carries the destination).
    const phonePrimary = { label: "Call (555) 010-2000", href: "tel:+15550102000" };
    assert.deepEqual(
      stage.resolveSectionCta(
        { label: "Book a Strategy Call", action: "/contact#quote" },
        routes,
        new Set(),
        phonePrimary,
        "/contact",
      ),
      phonePrimary,
    );
    // Any other route keeps its own label.
    assert.deepEqual(
      stage.resolveSectionCta(
        { label: "Back to overview", action: "/" },
        routes,
        new Set(),
        primary,
        undefined,
      ),
      { label: "Back to overview", href: "/" },
    );
  } finally {
    cleanupContext(ctx);
  }
});
