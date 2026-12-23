// L9_META: layer=test, role=page_acceptance, status=active, version=1.0.0
//
// The call to action, the headings and the visible copy of a rendered page, held to the accepted
// inputs. For each: a page that passes, one that fails and one that cannot be decided.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { packageValidation, siteExpectations } from "../../src/campaigns/site-expectations.js";
import {
  headingHierarchyVerdict,
  isAcceptedCopy,
  measurePageAcceptance,
  type PageAcceptanceExpectation,
  type PageAcceptanceFacts,
  primaryActionVerdict,
  visibleCopyVerdict,
} from "../../src/validation/page-acceptance.js";

const expectation = (
  over: Partial<PageAcceptanceExpectation["action"]> = {},
): PageAcceptanceExpectation => ({
  routes: [
    { slug: "/", noindex: false },
    { slug: "/contact", noindex: false },
    { slug: "/privacy", noindex: true },
  ],
  action: {
    asked: "Get a quote",
    primary: { label: "Get a quote", href: "/contact" },
    contact: { hrefs: ["mailto:hi@example.test"], form_action: null, embed_url: null },
    ...over,
  },
  copy: { texts: [], package_validation: { passed: true, detail: "passed" } },
});
const page = (route: string, over: Partial<PageAcceptanceFacts> = {}): PageAcceptanceFacts => ({
  route,
  viewport: { name: "mobile", width: 390, height: 844 },
  h1_count: 1,
  headings: [{ level: 1, text: "Title", size: 36, top: 100 }],
  links: [],
  forms: [],
  frames: [],
  visible_ids: [],
  copy: [],
  ...over,
});
type Link = PageAcceptanceFacts["links"][number];
const link = (over: Partial<Link> = {}): Link => ({
  href: "/contact/",
  label: "Get a Quote",
  region: "main",
  fault: null,
  ...over,
});
const contactPage = page("/contact", {
  links: [link({ href: "mailto:hi@example.test", label: "hi@example.test" })],
});
const action = (
  home: PageAcceptanceFacts,
  expected = expectation(),
  contact: PageAcceptanceFacts | null = contactPage,
) => primaryActionVerdict(home, expected, contact ? [home, contact] : [home]);

test("the primary action exists, can be used and leads to the verified contact", () => {
  assert.equal(action(page("/", { links: [link()] })).status, "PASS");
  assert.match(action(page("/")).detail, /no "Get a quote" action to \/contact/);
  const menu = page("/", { links: [link({ label: "Contact", region: "navigation" })] });
  assert.equal(action(menu).status, "FAIL", "a menu link to the same page is not the action");
  const footer = page("/", { links: [link({ region: "footer" })] });
  assert.equal(action(footer).status, "FAIL");
  const covered = page("/", { links: [link({ fault: "another element covers it" })] });
  assert.match(action(covered).detail, /another element covers it/);
});

test("an action that leads nowhere verified fails, whatever it looks like", () => {
  const home = page("/", { links: [link()] });
  assert.match(action(home, expectation(), page("/contact")).detail, /shows no contact/);
  const stranger = page("/contact", {
    links: [link({ href: "mailto:someone@else.test", label: "Write" })],
  });
  assert.equal(action(home, expectation(), stranger).status, "FAIL");
  assert.equal(action(home, expectation(), null).status, "UNDECIDED", "the page was not measured");
  const phone = expectation({ primary: { label: "Call 1", href: "tel:1" } });
  assert.match(action(home, phone).detail, /tel:1 is not a contact this build verified/);
  const anchored = expectation({ primary: { label: "Get a quote", href: "/contact#quote" } });
  assert.match(
    action(page("/", { links: [link({ href: "/contact#quote" })] }), anchored).detail,
    /nothing visible carries the id quote/,
  );
});

test("a form, an embedded form or a phone can be the contact", () => {
  const home = page("/", { links: [link()] });
  const served = (
    contact: Partial<PageAcceptanceExpectation["action"]["contact"]>,
    facts: Partial<PageAcceptanceFacts>,
  ) =>
    action(
      home,
      expectation({ contact: { hrefs: [], form_action: null, embed_url: null, ...contact } }),
      page("/contact", facts),
    ).status;
  const form_action = "https://forms.example.test/a";
  assert.equal(
    served({ form_action }, { forms: [{ action: form_action, visible: true }] }),
    "PASS",
  );
  assert.equal(
    served({ form_action }, { forms: [{ action: form_action, visible: false }] }),
    "FAIL",
  );
  assert.equal(
    served({ embed_url: form_action }, { frames: [{ src: form_action, visible: true }] }),
    "PASS",
  );
  const call = expectation({
    asked: null,
    primary: { label: "Call 1", href: "tel:1" },
    contact: { hrefs: ["tel:1"], form_action: null, embed_url: null },
  });
  const callLink = link({ href: "tel:1", label: "Call 1" });
  assert.equal(action(page("/", { links: [callLink] }), call).status, "PASS");
});

test("a site whose spec asks for no action is not failed; one that asks and has none is", () => {
  assert.equal(action(page("/"), expectation({ asked: null, primary: null })).status, "PASS");
  assert.match(
    action(page("/"), expectation({ primary: null })).detail,
    /asks for "Get a quote", but this build verified no contact/,
  );
  assert.equal(action(page("/privacy")).status, "PASS", "a page kept out of search");
});

test("one <h1> in the first screen, and no heading larger than the one it stands under", () => {
  const headings = (...entries: Array<[level: number, size: number, top?: number]>) =>
    headingHierarchyVerdict(
      page("/", {
        headings: entries.map(([level, size, top = 100]) => ({
          level,
          size,
          top,
          text: `h${level}`,
        })),
      }),
    );
  assert.equal(headings([1, 40], [2, 30], [3, 20], [2, 30]).status, "PASS");
  assert.equal(headings([1, 40], [2, 40.4]).status, "PASS", "sub-pixel rounding");
  assert.match(headings([1, 36], [2, 40.5]).detail, /h2 "h2" is 40\.5 px under h1 "h1" at 36 px/);
  assert.equal(headings([1, 40], [2, 20], [3, 24]).status, "FAIL");
  assert.equal(
    headings([1, 40], [2, 20], [2, 30], [3, 24]).status,
    "PASS",
    "its own parent counts",
  );
  assert.match(headings([1, 40, 830]).detail, /outside the first screen/);
  assert.equal(headings([2, 30]).status, "FAIL", "an <h1> nobody can see");
  assert.match(headingHierarchyVerdict(page("/", { h1_count: 2 })).detail, /2 <h1>/);
});

test("visible copy is a whole accepted text, whole sentences of one, or a fixed label", () => {
  const known = new Set(["Your CRM has the data. We bring it to life.", "Contact us"]);
  for (const text of [
    "Contact us",
    "Your CRM has the data.",
    "We bring it to life.",
    "(Contact us)",
    "·",
  ])
    assert.ok(isAcceptedCopy(text, known), text);
  for (const text of ["data", "the data. We bring", "contact us today", "Rated 5 of 5"])
    assert.ok(!isAcceptedCopy(text, known), text);
  const verdict = (copy: string[], validation = expectation().copy.package_validation) =>
    visibleCopyVerdict(page("/", { copy }), {
      texts: [...known],
      package_validation: validation,
    });
  assert.equal(verdict(["Contact us", "Skip to content"]).status, "PASS");
  assert.match(verdict(["Rated 5 of 5"]).detail, /"Rated 5 of 5"/);
  assert.equal(verdict(["Contact us"], null).status, "UNDECIDED");
  assert.equal(verdict(["Rated 5 of 5"], null).status, "FAIL", "foreign text fails regardless");
  assert.equal(verdict(["Contact us"], { passed: false, detail: "x" }).status, "FAIL");
});

test("a package's own validation: absent is undecided, a problem is a failure", () => {
  const validation = {
    seo_blueprint_passed: true,
    contract_passed: true,
    unsupported_claims: [],
    failed_requirements: [],
  };
  assert.equal(packageValidation({ routes: [] }), null);
  assert.equal(packageValidation({ routes: [], validation })?.passed, true);
  assert.deepEqual(
    packageValidation({ routes: [], validation: { ...validation, unsupported_claims: ["No. 1"] } }),
    { passed: false, detail: "No. 1" },
  );
});

test("the expectations of the committed sites come from their pinned inputs", () => {
  const qap = siteExpectations(
    process.cwd(),
    "semantic/sce-gdr-02/quantumaipartners_com.v3.compile-request.yaml",
  );
  assert.deepEqual(qap.routes, [
    "/",
    "/crm-transformation",
    "/revops",
    "/how-it-works",
    "/contact",
  ]);
  assert.deepEqual(qap.acceptance.action.primary, { label: "Get AI Here", href: "/contact" });
  assert.deepEqual(
    [...new Set(qap.acceptance.action.contact.hrefs)],
    ["mailto:ib@quantumaipartners.com"],
  );
  // The presentation orders the sections; every section of the package is among them.
  assert.equal(qap.render.get("/")?.section_order?.[2], "spec-component-6");
  assert.equal(qap.render.get("/")?.section_order?.length, 8);
  assert.equal(qap.render.get("/")?.internal_links?.links.length, 3);
  assert.equal(qap.acceptance.copy.package_validation?.passed, true);
  assert.ok(
    !qap.acceptance.copy.texts.some((text) => /graph illustration is conceptual/i.test(text)),
    "briefing notes and forbidden claims of the spec are not accepted copy",
  );
  const showcase = siteExpectations(
    process.cwd(),
    "semantic/sce-gdr-02/l9-showcase.v1.compile-request.yaml",
  );
  assert.equal(showcase.acceptance.action.asked, null);
  assert.equal(showcase.acceptance.copy.package_validation, null);
});

test("a real browser: a covered action, a large h2 and a foreign sentence are found where they are", async () => {
  const dist = mkdtempSync(join(tmpdir(), "acceptance-"));
  const write = (file: string, body: string) => {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(
      join(dist, file),
      `<!doctype html><html lang="en"><head><title>t</title><meta name="viewport" content="width=device-width"><style>h1{font-size:40px}h2{font-size:30px}@media(max-width:600px){h1{font-size:28px}.cover{position:fixed;inset:0;background:#fff}}</style></head><body>${body}</body></html>`,
    );
  };
  const cta = '<a href="/contact">Get a quote</a>';
  try {
    write(
      "index.html",
      `<main><h1>Title</h1>${cta}<p>Accepted text.</p><h2>Part</h2><p data-wb-template-copy>Any label</p><p style="display:none">Hidden words</p><details><summary>Part</summary><p>Rated 5 of 5</p></details></main>`,
    );
    write(
      "contact/index.html",
      '<main><h1>Title</h1><p><a href="mailto:hi@example.test">hi@example.test</a></p></main>',
    );
    write("privacy/index.html", `<main><h1>Title</h1>${cta}<div class="cover"></div></main>`);
    const expected = expectation();
    expected.routes[2] = { slug: "/privacy", noindex: false };
    expected.copy.texts = ["Title", "Part", "Accepted text.", "Get a quote", "hi@example.test"];
    const report = await measurePageAcceptance({ dist, expectation: expected });
    assert.deepEqual(report.errors, []);
    assert.deepEqual(
      report.rows
        .filter((row) => row.status !== "PASS")
        .map((row) => `${row.check} ${row.route} ${row.viewport}: ${row.detail}`),
      [
        'visible_copy / desktop: text from no accepted input: "Rated 5 of 5"',
        'heading_hierarchy / mobile: h2 "Part" is 30 px under h1 "Title" at 28 px',
        'visible_copy / mobile: text from no accepted input: "Rated 5 of 5"',
        'primary_action /privacy mobile: "Get a quote": another element covers it',
      ],
    );
    assert.equal(report.status, "FAIL");
    rmSync(join(dist, "contact"), { recursive: true });
    const missing = await measurePageAcceptance({ dist, expectation: expected });
    assert.deepEqual(missing.errors, ["/contact@desktop: HTTP 404", "/contact@mobile: HTTP 404"]);
    assert.ok(!missing.rows.some((row) => row.route === "/contact"), "no answer for that page");
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
