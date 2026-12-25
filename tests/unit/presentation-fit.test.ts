// L9_META: layer=test, role=presentation_fit, status=active, version=1.0.0
//
// A design that asks for what the run does not hold is refused with every reason at once, before
// anything is built from it (Campaign 16: two paid designs failed the build on a logo's name).
import assert from "node:assert/strict";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { presentationFitErrors } from "../../src/realization/presentationFit.js";

const paragraph = { kind: "paragraph", text: "Text." };
const steps = { kind: "steps", items: ["One", "Two"] };

const run = (over: { logo?: boolean; email?: string } = {}): BuildContext =>
  ({
    domainSpec: {
      client_id: "acme",
      seo_contract: { contact_email: over.email },
      assets: {
        providedImages: over.logo
          ? [{ id: "logo", path: "logo.png", altText: "Acme", intendedPlacement: "global:logo" }]
          : [],
      },
    },
    structuredContentPackage: {
      payload: {
        routes: [
          {
            route_id: "/",
            faqs: [{ question: "Q?", answer: "A." }],
            sections: [
              { section_id: "hero", heading: "Hello", blocks: [paragraph] },
              { section_id: "process", heading: "How", blocks: [steps] },
            ],
          },
        ],
      },
    },
  }) as unknown as BuildContext;

const spec = (home: object, brand_mark?: object) => ({
  visual_system: brand_mark ? { brand_mark } : {},
  routes: [{ route: "/", fold: ["heading", "lede"], ...home }],
});
const whole = [
  { content: ["hero"], tone: "accent" },
  { content: ["process"] },
  { content: ["faqs"] },
];

test("a design that uses only what the run holds has nothing to answer for", () => {
  assert.deepEqual(presentationFitErrors(run(), spec({ sections: whole })), []);
  const marked = spec(
    { fold: ["mark", "heading"], sections: whole },
    { asset: "global:logo", ground: "paper" },
  );
  assert.deepEqual(presentationFitErrors(run({ logo: true }), marked), []);
});

test("the logo is named as supplied, and is not asked for when there is none", () => {
  const named = spec({ sections: whole }, { asset: "global:brand_mark" });
  assert.match(presentationFitErrors(run({ logo: true }), named).join(), /must be global:logo/);
  assert.match(presentationFitErrors(run(), named).join(), /no logo is supplied/);
});

test("the logo's ground is the one its file is drawn on", () => {
  const marked = (ground: string) => spec({ sections: whole }, { asset: "global:logo", ground });
  const errors = (ground: string, file: "paper" | "ink") =>
    presentationFitErrors(run({ logo: true }), marked(ground), file);
  assert.deepEqual(errors("paper", "paper"), []);
  assert.deepEqual(errors("aperture", "ink"), []);
  assert.match(
    errors("none", "ink").join(),
    /ground must be ink: the logo's file is drawn on black/,
  );
  assert.match(errors("aperture", "paper").join(), /ground must be paper/);
});

test("a third plain entry in the same arrangement on the same ground is refused", () => {
  const plain = { arrangement: { layout: "stack" } };
  const [hero, process, faqs] = whole.map(({ content }) => ({ content, ...plain }));
  assert.match(
    presentationFitErrors(run(), spec({ sections: [hero, process, faqs] })).join(),
    /hero, process, faqs follow each other as layout stack on ground/,
  );
  for (const change of [{ tone: "inverse" }, { image: { role: "yard" } }, { scene: {} }])
    assert.deepEqual(
      presentationFitErrors(run(), spec({ sections: [hero, { ...process, ...change }, faqs] })),
      [],
    );
});

test("a diagram never shows the same words in two states", () => {
  const drawn = (kind: string, ...items: (number | undefined)[]) => ({
    ...spec({
      sections: whole.map((entry) =>
        entry.content[0] === "process"
          ? {
              ...entry,
              figure: { kind, steps: items.map((item) => ({ section: "process", item })) },
            }
          : entry,
      ),
    }),
  });
  assert.deepEqual(presentationFitErrors(run(), drawn("diagram", 0, 1)), []);
  assert.deepEqual(presentationFitErrors(run(), drawn("illustration", undefined, undefined)), []);
  assert.match(
    presentationFitErrors(run(), drawn("diagram", undefined, undefined)).join(),
    /the same words in more than one state/,
  );
});

test("a relationship graph has enough points to be one", () => {
  const graph = (states: string[]) =>
    presentationFitErrors(
      run(),
      spec({
        sections: [
          { content: ["hero"] },
          {
            content: ["process"],
            figure: {
              kind: "illustration",
              capability: "website-bot.capability/relationship-graph-illustration@1",
              states,
            },
          },
          { content: ["faqs"] },
        ],
      }),
    ).join();
  assert.match(graph(["rows", "graph"]), /needs three states or more/);
  assert.doesNotMatch(graph(["account", "contact", "prospect"]), /three states/);
});

test("content is never left out, faqs included", () => {
  const errors = presentationFitErrors(run(), spec({ sections: [{ content: ["hero"] }] }));
  assert.deepEqual(errors, ["/: arrange every content section; missing process, faqs"]);
});

test("every unmet reference is reported at once", () => {
  const errors = presentationFitErrors(
    run(),
    spec({
      fold: ["heading", "lede", "channel"],
      sections: [
        { content: ["process"], block_roles: [{ section: "process", block: 0, role: "lede" }] },
        { content: ["hero"], figure: { steps: [{ section: "process", item: 2 }] } },
        { content: ["faqs"], block_roles: [{ section: "hero", block: 4, role: "lede" }] },
      ],
    }),
  );
  for (const reason of [
    /fold lede: the first section holds no paragraph/,
    /fold channel: no contact address is supplied/,
    /gives lede to block 0 of process, a steps block/,
    /names item 2 of process, which has 2/,
    /names block 4 of hero, which has 1/,
  ])
    assert.ok(
      errors.some((error) => reason.test(error)),
      `${reason} in ${errors.join("; ")}`,
    );
  assert.equal(errors.length, 5);
});

test("a page opens on the whole width of the screen", () => {
  const opening = (over: object) =>
    presentationFitErrors(
      run({ logo: true }),
      spec(
        {
          sections: [
            { content: ["hero"], arrangement: { layout: "stack", align: "start" }, ...over },
            { content: ["process"], tone: "surface" },
            { content: ["faqs"] },
          ],
        },
        { asset: "global:logo" },
      ),
    );
  assert.match(opening({}).join(), /leaves the right half of a wide screen empty/);
  for (const filled of [
    { arrangement: { layout: "split", align: "start" } },
    { arrangement: { layout: "stack", align: "center" } },
    { image: { role: "yard" } },
    { mark: { placement: "beside_end" } },
    { intent: "contact" },
  ])
    assert.deepEqual(opening(filled), []);
  assert.match(opening({ mark: { placement: "above" } }).join(), /right half/);
});

test("the logo is shown large once, where the site opens", () => {
  const mark = { placement: "beside_end" };
  const shown = (route: string, sections: object[], fold = ["heading"]) =>
    presentationFitErrors(run({ logo: true }), {
      visual_system: { brand_mark: { asset: "global:logo" } },
      routes: [{ route, fold, sections }],
    }).join();
  const [hero, process, faqs] = whole;
  assert.doesNotMatch(shown("/", [{ ...hero, mark }, process, faqs]), /mark/);
  assert.match(shown("/", [hero, { ...process, mark }, faqs]), /shown again below the first/);
  const start = { arrangement: { layout: "stack", align: "start" } };
  const above = { ...hero, ...start, mark: { placement: "above" } };
  assert.match(shown("/about", [above]), /already carries the logo/);
  assert.match(shown("/about", [{ ...hero, ...start }], ["mark"]), /already carries the logo/);
  assert.doesNotMatch(shown("/about", [{ ...hero, ...start, mark }]), /carries the logo/);
  const centred = { ...above, arrangement: { layout: "stack", align: "center" } };
  assert.doesNotMatch(shown("/about", [centred], ["mark", "heading"]), /carries the logo/);
});

test("a label repeats no heading, and a diagram counts no states it already shows", () => {
  const labelled = (sections: object[]) => presentationFitErrors(run(), spec({ sections })).join();
  const [hero, process, faqs] = whole;
  assert.match(
    labelled([hero, { ...process, label: "how" }, faqs]),
    /repeats the heading of process; leave it out/,
  );
  assert.match(
    labelled([hero, process, { ...faqs, label: "How" }]),
    /arrange both in one entry, without a label/,
  );
  assert.equal(labelled([hero, process, { ...faqs, label: "Questions" }]), "");
  const steps = [0, 1].map((item) => ({ section: "process", item }));
  const figure = { kind: "diagram", stage_indicator: true, steps };
  assert.match(labelled([hero, { ...process, figure }, faqs]), /leave stage_indicator out/);
});

test("copy that speaks of a drawing on the page gets one", () => {
  const promise = (text: string, figure?: object) => {
    const ctx = run();
    const page = ctx.structuredContentPackage?.payload.routes[0] as unknown as {
      sections: { blocks: object[] }[];
    };
    (page.sections[0] as { blocks: object[] }).blocks = [{ kind: "paragraph", text }];
    const [hero, ...rest] = whole;
    return presentationFitErrors(
      ctx,
      spec({ sections: [{ ...hero, ...(figure ? { figure } : {}) }, ...rest] }),
    ).join();
  };
  const said = "The graph shown here is a conceptual illustration.";
  assert.match(promise(said), /the copy of hero speaks of a drawing the page does not show/);
  assert.equal(promise(said, { kind: "illustration" }), "");
  assert.equal(promise("We model your records as a graph of accounts."), "");
});

test("questions stand with the section that introduces them", () => {
  const ctx = run();
  const page = ctx.structuredContentPackage?.payload.routes[0] as unknown as { sections: object[] };
  page.sections.push({ section_id: "ask", heading: "Questions", blocks: [paragraph] });
  const [hero, process, faqs] = whole;
  const ask = { content: ["ask"], tone: "surface" };
  const said = (...sections: unknown[]) => presentationFitErrors(ctx, spec({ sections })).join();
  assert.match(said(hero, ask, process, faqs), /ask introduces the questions; put faqs in its/);
  assert.equal(said(hero, process, ask, faqs), "");
  assert.equal(said(hero, process, { content: ["ask", "faqs"] }), "");
});
