// L9_META: layer=test, role=contact_action_contract, status=active, version=1.0.0
//
// DES-1 (operator decision D15): the contact route renders a verified contact
// action, a provider-hosted Cognito Forms embed or else the contact email, and
// the primary CTA leads there. The provider is asked for the form's page once
// and nothing is submitted to it or sent to the mailbox; the email's format is
// all that is checked. A malformed, unproven or unconfigured value renders nothing.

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
import { readAssembledSite } from "../helpers/buildContractOracle.js";
import {
  editRealizedSiteData,
  realizeCompilerPathFixture,
  realizedSiteData,
} from "../helpers/compilerPathFixture.js";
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

/** A fetch that fails the test if anything is requested anywhere. */
const noNetwork = async (): Promise<Response> => {
  assert.fail("only a well-formed embed address is ever requested");
};

/** The provider serving the form's page, as Cognito Forms does for a real embed address. */
const providerServes = async (): Promise<Response> =>
  new Response("<!doctype html><title>Form</title>", {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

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

type FetchImpl = ConstructorParameters<typeof LeadEndpointVerificationStage>[0];

async function verify(ctx: BuildContext, fetchImpl: FetchImpl = noNetwork, timeoutMs = 1_000) {
  await new LeadEndpointVerificationStage(fetchImpl, NOW, timeoutMs).run(ctx);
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
    const requests: { url: string; init: RequestInit }[] = [];
    const verification = await verify(ctx, async (input, init = {}) => {
      requests.push({ url: String(input), init });
      return await providerServes();
    });
    assert.deepEqual(
      requests.map(({ url, init }) => [url, init.method, init.redirect, init.body]),
      [[EMBED, "GET", "manual", undefined]],
      "one GET of the embed address, and nothing submitted",
    );
    assert.equal(verification?.status, "verified");
    assert.equal(verification?.kind, "embedded_form");
    assert.match(verification?.reason ?? "", /form loads at its provider; delivery not tested/);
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

void test("an embed the provider does not serve is not verified, and the reason says what it answered", async () => {
  const html = { "content-type": "text/html" };
  const login = `https://www.cognitoforms.com/login?returnUrl=${encodeURIComponent(EMBED)}`;
  const cases: [string, NonNullable<FetchImpl>, RegExp, number | undefined][] = [
    [
      // What Cognito Forms answers for a wrong key or form number; the login page itself is a 200.
      "a redirect to the login page",
      async () => new Response(null, { status: 302, headers: { location: login } }),
      /redirects the embed address to https:\/\/www\.cognitoforms\.com\/login \(HTTP 302\)/,
      302,
    ],
    ["an error", async () => new Response("x", { status: 404, headers: html }), /HTTP 404/, 404],
    ["an empty success", async () => new Response(null, { status: 204 }), /HTTP 204/, 204],
    ["another type", async () => Response.json({}), /application\/json, not HTML/, 200],
    [
      "a network error",
      async () => {
        throw new TypeError("getaddrinfo ENOTFOUND");
      },
      /unreachable: getaddrinfo ENOTFOUND/,
      undefined,
    ],
    [
      "no answer",
      (_input, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      /did not answer the embed address within 20ms/,
      undefined,
    ],
  ];
  for (const [name, answer, reason, httpStatus] of cases)
    for (const contact_email of [undefined, EMAIL]) {
      const ctx = context({
        contact_route: "/contact",
        contact_email,
        contact_form: { provider: "cognito_forms", embed_url: EMBED },
      });
      try {
        const verification = await verify(ctx, answer, 20);
        const check = verification?.checks.find((entry) => entry.subject === "embedded_form");
        assert.equal(check?.status, "failed", name);
        assert.match(check?.reason ?? "", reason, name);
        assert.equal(check?.httpStatus, httpStatus, name);
        // It never renders: the email stands in when there is one, else nothing does.
        assert.equal(verifiedContactAction(ctx)?.kind, contact_email ? "email" : undefined, name);
        assert.match(verification?.reason ?? "", reason, name);
      } finally {
        cleanupContext(ctx);
      }
    }
});

void test("a plan or a dry run asks the provider nothing and verifies no embed", async () => {
  for (const planned of [{ mode: "plan" as const }, { dryRun: true }]) {
    const ctx = context({
      contact_route: "/contact",
      contact_form: { provider: "cognito_forms", embed_url: EMBED },
    });
    try {
      Object.assign(ctx, planned);
      const check = (await verify(ctx))?.checks.find((entry) => entry.subject === "embedded_form");
      assert.equal(check?.status, "skipped");
      assert.equal(verifiedContactAction(ctx), undefined);
    } finally {
      cleanupContext(ctx);
    }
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
    assert.match(verification?.reason ?? "", /address format checked only/);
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
    const check = verification?.checks.find((entry) => entry.subject === "embedded_form");
    assert.equal(check?.status, "failed");
    assert.match(check?.reason ?? "", /is not a Cognito Forms host/, "refused without a request");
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

void test("the operator's label leads to the contact route when its contact action is verified", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await verify(ctx);
    await realizeCompilerPathFixture(ctx);
    const lead = realizedSiteData(ctx.outputDir).leadCapture;
    assert.deepEqual(lead.primary_action, { label: LABEL, href: "/contact" });
    // No lead form was verified, so no form action is rendered.
    assert.equal(lead.form_action, null);
  } finally {
    cleanupContext(ctx);
  }
});

void test("the verified contact action reaches the contact route (M5-MIG-G07)", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await verify(ctx);
    await realizeCompilerPathFixture(ctx);
    const lead = realizedSiteData(ctx.outputDir).leadCapture as { contact_action?: unknown };
    assert.deepEqual(lead.contact_action, { kind: "email", route: "/contact", email: EMAIL });
  } finally {
    cleanupContext(ctx);
  }
});

void test("without contact-action evidence there is no primary CTA and no contact action", async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await realizeCompilerPathFixture(ctx);
    const lead = realizedSiteData(ctx.outputDir).leadCapture as { contact_action?: unknown };
    assert.equal(realizedSiteData(ctx.outputDir).leadCapture.primary_action, null);
    assert.equal(lead.contact_action ?? null, null);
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

void test("a section CTA to the contact route carries the operator's primary label (open gap M5-MIG-G08)", {
  todo: "M5-MIG-G08: secondaryAction (templates/sce-gdr-02/src/lib/presentation.ts.template) renders a content CTA's own label and stored action, even when it leads to the operator's primary destination. Owner: L3 shell templates.",
}, async () => {
  const ctx = context({ contact_email: EMAIL, contact_route: "/contact" });
  try {
    await verify(ctx);
    await realizeCompilerPathFixture(ctx);
    const primary = { label: LABEL, href: "/contact" };
    // A fragment on the primary destination is still the primary action (audit AUD2-F11).
    for (const cta of [
      { label: "Start the Conversation", action: "/contact" },
      { label: "Book a Strategy Call", action: "/contact#quote" },
    ]) {
      editRealizedSiteData(ctx.outputDir, (site) => {
        const home = site.content.find((route) => route.path === "/");
        const shown = site.presentation.routes.find((route) => route.route === "/");
        assert.ok(home?.sections[0] && shown?.sections[0]);
        home.sections[0].cta = cta;
        shown.sections[0].actions = "secondary";
      });
      const [first] = readAssembledSite(ctx.outputDir, ["/"]).pages.get("/") ?? [];
      assert.deepEqual(first?.actions, [primary], cta.action);
    }
  } finally {
    cleanupContext(ctx);
  }
});
