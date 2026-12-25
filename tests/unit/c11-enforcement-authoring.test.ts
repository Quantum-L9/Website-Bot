// L9_META: layer=test, role=c11_enforcement_authoring, status=active, version=1.0.0
//
// Campaign 11 L7, obligations E4, E5, E8 (invariants I01, I02, I07): semantic
// authoring never carries implementation. Positive witnesses run the guards over
// this repository; each negative witness plants one attack and must be refused.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  clientIdentities,
  executableFragmentFindings,
  fragmentClassesIn,
  listFiles,
  opaqueAssetFindings,
  semanticChannelFindings,
  templateIdentityFindings,
} from "../../scripts/validate-l9-boundaries.mjs";
import { llmSiteTreeFindings } from "../../scripts/validate-llm-wiring.mjs";
import { QAP_REQUEST, ROOT, withCopy } from "../fixtures/c11-enforcement/repo.js";

const refused = (findings: string[], pattern: RegExp) =>
  assert.ok(
    findings.some((finding) => pattern.test(finding)),
    `expected a refusal matching ${pattern}, got:\n${findings.join("\n") || "(none)"}`,
  );

/* ---------------- E4: no executable code disguised as a semantic or configuration value ---------------- */

void test("E4 positive: every semantic spec, compile request and profile in this repository is free of executable fragments", () => {
  assert.deepEqual(semanticChannelFindings(ROOT), []);
});

void test("E4 positive: ordinary copy, URLs, emails, digests and declared pattern tokens are semantic values", () => {
  const benign = {
    headline: "R&D-led CRM upgrades, 24/7 support & 3 < 4 hours response",
    url: "https://www.example-client.com/contact/",
    email: "hello@example-client.com",
    digest: "sha256:0da4b5b16334950e2fc9bd955ca695b43644c15068761f76bb4e9baa51f89b02",
    selector: { $select: { source: "$root", selector: "$.body.routes[0].title" } },
    seo: {
      title_pattern: "{Page Topic} | Brand",
      description_pattern: "Support for {Audience} across {Primary Region}.",
    },
  };
  assert.deepEqual(executableFragmentFindings(benign), []);
});

const ATTACKS: Array<[string, string, string]> = [
  ["markup", "Welcome <b>home</b>", "markup"],
  ["<script>", "<script>alert(1)</script>", "script"],
  ["upper-case <SCRIPT>", "<SCRIPT SRC=//evil.example/x.js></SCRIPT>", "script"],
  ["mixed-case event handler", '" OnMouseOver="steal()', "event_handler"],
  ["mixed-case scheme", "JaVaScRiPt:alert(1)", "script_url"],
  ["style=", 'x" style="position:fixed', "style_attribute"],
  ["event-handler attribute", '" onmouseover="steal()', "event_handler"],
  ["javascript: URL", "javascript:alert(document.cookie)", "script_url"],
  ["data: URL", "data:text/html;base64,PHNjcmlwdD4=", "data_url"],
  ["CSS expression", "red; background: url(https://evil.example/x.png)", "css_expression"],
  ["CSS expression()", "width: expression(alert(1))", "css_expression"],
  ["template syntax {{ }}", "Hello {{ user.name }}", "template_syntax"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal interpolation attack under test
  ["interpolation ${ }", "Total ${process.env.SECRET}", "template_syntax"],
  ["Astro/JSX expression", "{Astro.props.title}", "template_syntax"],
  ["compiler slot", "<<l9:json:spec>>", "template_syntax"],
  ["HTML-entity encoded", "&lt;script&gt;alert(1)&lt;/script&gt;", "script"],
  ["numeric-entity encoded scheme", "&#x6a;avascript:alert(1)", "script_url"],
  ["percent encoded", "%3Cscript%3Ealert(1)%3C%2Fscript%3E", "script"],
  ["double percent encoded", "%253Cscript%253E", "script"],
  ["unicode-escape encoded", "\\u003cscript\\u003ealert(1)", "script"],
  ["whitespace-split scheme", "java\tscript:alert(1)", "script_url"],
];

for (const [attack, value, klass] of ATTACKS) {
  void test(`E4 negative (${attack}): the value is refused as ${klass}`, () => {
    // The guard names the refused class itself; the witness reads it back exactly.
    assert.ok(
      fragmentClassesIn(value).includes(klass),
      `${klass} not in ${fragmentClassesIn(value)}`,
    );
    const [finding] = executableFragmentFindings({ body: { hero: { headline: value } } });
    assert.ok(finding?.startsWith("$.body.hero.headline: executable fragment ("), finding);
  });
}

void test("E4 negative (nested strings and arrays): code at any depth is refused with its path", () => {
  const findings = executableFragmentFindings({
    body: { routes: [{ sections: [["ok", ["<img src=x onerror=alert(1)>"]]] }] },
  });
  refused(findings, /\$\.body\.routes\[0\]\.sections\[0\]\[1\]\[0\]: executable fragment/);
});

void test("E4 negative (key): code smuggled in an object key is refused", () => {
  refused(
    executableFragmentFindings({ body: { "<script>x</script>": "ok" } }),
    /executable fragment in key/,
  );
});

void test("E4 negative (pattern field): a *_pattern field still refuses executable forms", () => {
  refused(
    executableFragmentFindings({ seo: { title_pattern: "{Astro.props.title} | Brand" } }),
    /template_syntax/,
  );
  refused(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal interpolation attack under test
    executableFragmentFindings({ seo: { title_pattern: "${title} | Brand" } }),
    /template_syntax/,
  );
  refused(executableFragmentFindings({ seo: { title_pattern: "<b>{Page Topic}</b>" } }), /markup/);
});

void test("E4 negative (spec field channel): an executable fragment in a semantic spec is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml("semantic/quantumaipartners_com.semantic-spec.yaml", (doc) => {
        (doc.body as Record<string, unknown>).tagline = '<div style="display:none">x</div>';
      }),
    (copy) =>
      refused(
        semanticChannelFindings(copy.root),
        /quantumaipartners_com\.semantic-spec\.yaml\.body\.tagline/,
      ),
  );
});

void test("E4 negative (compile-request and binding-parameter channel): an executable literal in request values is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_REQUEST, (doc) => {
        const outputs = doc.outputs as Array<Record<string, unknown>>;
        outputs[0].values = {
          ...(outputs[0].values as object),
          banner: { $literal: "<script src=//evil.example/x.js></script>" },
        };
      }),
    (copy) =>
      refused(
        semanticChannelFindings(copy.root),
        /compile-request\.yaml\.outputs\[0\]\.values\.banner/,
      ),
  );
});

void test("E4 negative (profile channel): an executable value in a compilation profile is refused", () => {
  withCopy(
    (copy) =>
      copy.write(
        "semantic/sce-gdr-01/compilation-profile.yaml",
        `${copy.read("semantic/sce-gdr-01/compilation-profile.yaml")}theme_css: "body{background:url(javascript:alert(1))}"\n`,
      ),
    (copy) => refused(semanticChannelFindings(copy.root), /compilation-profile\.yaml\.theme_css/),
  );
});

void test("E4 negative (environment-provided setting): an executable value consumed at realization is refused", () => {
  refused(
    executableFragmentFindings(
      { PUBLIC_BRAND_COLOR: "#fff;background-image:url(//evil.example/p)" },
      "env",
    ),
    /env\.PUBLIC_BRAND_COLOR/,
  );
});

/* ---------------- E5: no bespoke site disguised as a template or asset ---------------- */

const templates = (root: string) =>
  templateIdentityFindings(join(root, "templates"), clientIdentities(root));

void test("E5 positive: the reusable templates carry no client identity and no asset is a page or bundle", () => {
  const identities = clientIdentities(ROOT);
  // One identity per client, and one DomainSpec envelope per client at the top of semantic/ or, for a
  // qualification client, of semantic/c16/ (finding L4-G5: the count is derived, never fixed at two).
  const domainSpecs = [
    ...new Set(
      ["semantic", "semantic/c16"]
        .flatMap((folder) => readdirSync(join(ROOT, folder)))
        .filter((name) => name.endsWith(".semantic-spec.yaml")),
    ),
  ];
  assert.ok(domainSpecs.length >= 2, "at least two authored clients");
  assert.equal(
    identities.length,
    domainSpecs.length,
    "every authored client contributes identity literals",
  );
  for (const identity of identities) assert.ok(identity.literals.length >= 3, identity.spec);
  // Pure white and black identify no client (Replay Plumbing's palette names #FFFFFF).
  for (const identity of identities)
    for (const extreme of ["#ffffff", "#000000"])
      assert.ok(!identity.literals.includes(extreme), `${identity.spec} counts ${extreme}`);
  assert.deepEqual(templates(ROOT), []);
  assert.deepEqual(opaqueAssetFindings(ROOT), []);
});

const TEMPLATE = "templates/sce-gdr-01/src/components/Sections.astro.template";
const TEMPLATE_ATTACKS: Array<[string, string, RegExp]> = [
  ["client name", "<p>Quantum AI Partners</p>", /client literal "quantum ai partners"/],
  [
    "client domain",
    '<a href="https://supplementalinsurancepros.com/">',
    /client literal "supplementalinsurancepros\.com"/,
  ],
  ["client palette", "<style>.hero{color:#a56bfa}</style>", /client literal "#a56bfa"/],
  [
    "client copy",
    "<p>Enrich and visualize your CRM, activate AI RevOps, and help move more opportunities toward closed deals.</p>",
    /client literal "enrich and visualize your crm/,
  ],
  [
    "client email",
    '<a href="mailto:ib@quantumaipartners.com">',
    /client literal "ib@quantumaipartners\.com"/,
  ],
  [
    "one-client conditional branch",
    "{site.client_id === 'acme_com' && <Hero />}",
    /one-client conditional branch/,
  ],
  [
    "reversed conditional branch",
    "{'www.acme.com' === site.hostname ? <A /> : <B />}",
    /one-client conditional branch/,
  ],
];

for (const [attack, planted, pattern] of TEMPLATE_ATTACKS) {
  void test(`E5 negative (${attack} in templates/**): the template is refused`, () => {
    withCopy(
      (copy) => copy.write(TEMPLATE, `${copy.read(TEMPLATE)}\n${planted}\n`),
      (copy) => refused(templates(copy.root), pattern),
    );
  });
}

void test("E5 negative (pre-built page passed as an asset): an opaque asset that is a page or bundle is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_REQUEST, (doc) => {
        const outputs = doc.outputs as Array<Record<string, unknown>>;
        outputs.push({
          id: "home-prebuilt",
          path: "src/pages/index.html",
          asset: { path: "inputs/prebuilt/index.html", digest: "sha256:0" },
        });
      }),
    (copy) =>
      refused(
        opaqueAssetFindings(copy.root),
        /home-prebuilt passes a page or bundle as an opaque asset/,
      ),
  );
});

void test("E5 negative (bundle disguised as media): an asset whose bytes are markup is refused", () => {
  withCopy(
    (copy) => {
      copy.write(
        "inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg",
        "<!DOCTYPE HTML><HTML><SCRIPT>x()</SCRIPT></HTML>",
      );
    },
    (copy) => refused(opaqueAssetFindings(copy.root), /carries markup or script/),
  );
});

/* ---------------- E8: no direct site-code generation path ---------------- */

function codeFiles(top: string) {
  return listFiles(join(ROOT, top), (path) => /\.(ts|tsx|js|mjs)$/.test(path)).map((rel) => ({
    rel: `${top}/${rel}`,
    text: readFileSync(join(ROOT, top, rel), "utf8"),
  }));
}

void test("E8 positive: no module that calls an LLM reaches the site tree or writes site source", () => {
  const files = [...codeFiles("src"), ...codeFiles("scripts")].filter(
    (file) => file.rel !== "scripts/validate-llm-wiring.mjs",
  );
  const callers = files.filter((file) =>
    /\.(generateContent|designReasoning|strategize)\s*\(/.test(file.text),
  );
  assert.ok(callers.length >= 4, "the guard sees the real LLM-calling stages");
  assert.deepEqual(llmSiteTreeFindings(files), []);
});

void test("E8 positive: an LLM stage that writes its own evidence (report JSON, fetched reference HTML) is not a site-code path", () => {
  const evidenceWriter = {
    rel: "src/stages/JudgeStage.ts",
    text: 'const verdict = await ctx.llm.validateLayout(prompt);\nwriteFileSync(join(evidenceDir, "page.html"), html);\nwriteFileSync(reportPath, JSON.stringify(verdict));',
  };
  assert.deepEqual(llmSiteTreeFindings([evidenceWriter]), []);
});

const LLM_ATTACKS: Array<[string, string, RegExp]> = [
  [
    "stage output into the site tree",
    'const copy = await ctx.llm.generateContent(p);\nawait writeFile(join(ctx.outputDir, "src/data/copy.ts"), copy);',
    /reaches the site tree/,
  ],
  [
    "model markup as a page",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text of a rogue stage under test
    "const html = await this.llm.designReasoning(p);\nwriteFileSync(`${root}/src/pages/index.astro`, html);",
    /writes site source/,
  ],
  [
    "model CSS as styles",
    'const css = await llm.strategize(p);\nwriteFileSync(join(out, "tokens.css"), css);',
    /writes site source/,
  ],
  [
    "model output copied into public/",
    'const svg = await llm.generateContent(p);\ncpSync(tmp, join(site, "public/art.svg"));',
    /writes site source/,
  ],
];

for (const [attack, source, pattern] of LLM_ATTACKS) {
  void test(`E8 negative (${attack}): the module is refused`, () => {
    refused(llmSiteTreeFindings([{ rel: "src/stages/RogueStage.ts", text: source }]), pattern);
  });
}
