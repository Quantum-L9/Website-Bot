// L9_META: layer=test, role=business_entities, status=active, version=1.0.0
//
// Who the business is and where (src/realization/businessEntities.ts): an office is described only
// when it is declared and a page names it, a territory is never an office, and nothing undeclared is
// stated.
import assert from "node:assert/strict";
import test from "node:test";
import { siteSpecFromDomainSpec } from "../../src/discoverability/site-spec.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import {
  localBusinessDocuments,
  serviceDocument,
  siteIdentityDocuments,
} from "../../src/realization/businessEntities.js";

type DomainSpec = BuildContext["domainSpec"];
type Content = NonNullable<Parameters<typeof localBusinessDocuments>[1]>;

const SITE = "https://acme.example";
const spec = (overrides: Record<string, unknown> = {}): DomainSpec =>
  ({
    client_id: "acme",
    business_name: "Acme",
    vertical: "widget_repair",
    geography: { states: ["TN", "KY"], primary_state: "TN" },
    routes: ["/", "/contact", "/memphis"].map((slug) => ({ slug, title: slug, components: [] })),
    seo_contract: { site_url: "acme.example", phone: "+1-615-555-0100" },
    ...overrides,
  }) as unknown as DomainSpec;
const offices = (...physical_locations: { city: string; state: string }[]) => ({
  geography: { states: ["TN", "KY"], primary_state: "TN", physical_locations },
});
const NASHVILLE = { city: "Nashville", state: "TN" };
const MEMPHIS = { city: "Memphis", state: "TN" };

const page = (path: string, text: string, inputs: object = {}) => ({
  route_id: path,
  path,
  sections: [{ section_id: "s1", blocks: [{ kind: "paragraph", text }] }],
  faqs: [],
  schema_content_inputs: inputs,
});
const content = (...routes: object[]) => routes as unknown as Content;
/** What each page says of the business: page, type and city of every office on it. */
const placed = (declared: DomainSpec, ...routes: object[]) =>
  localBusinessDocuments(declared, content(...routes)).map(([key, document]) => [
    key,
    ...(
      document as { about: { "@type": unknown; address: { addressLocality: string } }[] }
    ).about.map((node) => `${String(node["@type"])} ${node.address.addressLocality}`),
  ]);
const VISIT = page("/contact", "Visit our office in Nashville, TN.");

test("a declared office a page names is a LocalBusiness of the site's Organization, with declared facts only", () => {
  assert.deepEqual(localBusinessDocuments(spec(offices(NASHVILLE)), content(VISIT)), [
    [
      "WebPage:/contact",
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "@id": `${SITE}/contact/#webpage`,
        url: `${SITE}/contact/`,
        about: [
          {
            "@type": "LocalBusiness",
            "@id": `${SITE}/#location-nashville-tn`,
            name: "Acme",
            url: SITE,
            telephone: "+1-615-555-0100",
            address: {
              "@type": "PostalAddress",
              addressLocality: "Nashville",
              addressRegion: "TN",
              addressCountry: "US",
            },
            parentOrganization: { "@id": `${SITE}/#organization` },
          },
        ],
      },
    ],
  ]);
});

test("a territory, a market city or a named place is never an office", () => {
  for (const declared of [
    spec(),
    spec({ business_facts: { service_areas: ["Nashville, TN"] } }),
    spec({ business_facts: { locality: "Nashville, TN", service_area_model: "local" } }),
    spec({ seo_contract: { site_url: "acme.example", city: "Nashville" } }),
  ])
    assert.deepEqual(placed(declared, VISIT), []);
});

test("an office no page shows is not published", () => {
  const declared = spec(offices(NASHVILLE));
  const hidden: Record<string, object[] | undefined> = {
    "no page names it": [page("/", "We repair widgets.")],
    "the city without its state": [page("/", "Serving Nashville and beyond.")],
    "another state's city": [page("/", "Visit Nashville, IN.")],
    "part of a longer name": [page("/", "New Nashville, TNT storage.")],
    "only in text the shell does not render": [
      {
        ...page("/", ""),
        sections: [
          {
            section_id: "s1",
            eyebrow: "Nashville, TN",
            blocks: [{ kind: "quote", text: "Great shop in Nashville, TN" }],
          },
        ],
      },
    ],
    "a page the site does not have": [page("/gone", "Nashville, TN")],
    "a page that opts out": [page("/contact", "Nashville, TN", { local_business: false })],
  };
  for (const [reason, routes] of Object.entries(hidden))
    assert.deepEqual(placed(declared, ...(routes ?? [])), [], reason);
  assert.deepEqual(localBusinessDocuments(declared, undefined), [], "copy not at hand");
});

test("several offices are several businesses, each only on the pages that name it", () => {
  assert.deepEqual(
    placed(
      spec(offices(NASHVILLE, MEMPHIS)),
      page("/", "Offices in Nashville, Tennessee and Memphis, TN."),
      page("/memphis", "Our Memphis, TN shop."),
      page("/contact", "Call us."),
    ),
    [
      ["WebPage:/", "LocalBusiness Nashville", "LocalBusiness Memphis"],
      ["WebPage:/memphis", "LocalBusiness Memphis"],
    ],
  );
  const again = () =>
    JSON.stringify(localBusinessDocuments(spec(offices(NASHVILLE)), content(VISIT)));
  assert.equal(again(), again(), "an office keeps its @id between builds");
});

test("a remote-first or national business has no local listing, and an operator can rule one out", () => {
  for (const model of ["remote_first", "national"])
    assert.deepEqual(
      placed(spec({ ...offices(NASHVILLE), business_facts: { service_area_model: model } }), VISIT),
      [],
      model,
    );
  const rules = (...schema_rules: string[]) =>
    spec({ ...offices(NASHVILLE), seo_contract: { site_url: "acme.example", schema_rules } });
  assert.deepEqual(placed(rules("Organization", "Service"), VISIT), []);
  assert.equal(placed(rules("Organization", "LocalBusiness"), VISIT).length, 1);
});

test("the trade is stated only when it was declared", () => {
  const typeOf = (overrides: Record<string, unknown>) =>
    placed(spec({ ...offices(NASHVILLE), ...overrides }), VISIT)[0]?.[1];
  assert.equal(typeOf({ vertical: "Plumbing" }), "LocalBusiness,Plumber Nashville");
  assert.equal(typeOf({ vertical: "roofing_renovations" }), "LocalBusiness Nashville");
  assert.equal(
    typeOf({ seo_contract: { site_url: "acme.example", schema_rules: ["Electrician"] } }),
    "LocalBusiness,Electrician Nashville",
  );
});

test("a service is offered where the business works, and names no place that was not declared", () => {
  const areas = (overrides: Record<string, unknown>) =>
    (serviceDocument(spec(overrides)) as { areaServed?: object[] }).areaServed;
  const state = (name: string) => ({ "@type": "State", name });
  assert.deepEqual(areas({}), [state("Tennessee"), state("Kentucky")]);
  assert.deepEqual(areas({ geography: { states: ["US"], primary_state: "US" } }), [
    { "@type": "Country", name: "US" },
  ]);
  assert.deepEqual(areas({ business_facts: { service_areas: ["Franklin, TN", "East End"] } }), [
    { "@type": "Place", name: "Franklin, TN" },
    { "@type": "Place", name: "East End" },
    state("Tennessee"),
    state("Kentucky"),
  ]);
  assert.equal(areas({ geography: { states: ["XX"], primary_state: "XX" } }), undefined);
});

test("a service is named as the operator names it", () => {
  const named = (overrides: Record<string, unknown>) => {
    const { name, serviceType } = serviceDocument(spec(overrides)) as Record<string, unknown>;
    return [name, serviceType];
  };
  assert.deepEqual(named({}), ["Acme — widget repair", "widget repair"]);
  assert.deepEqual(named({ business_facts: { service_lines: ["Repair", "Rental"] } }), [
    "Acme — Repair, Rental",
    ["Repair", "Rental"],
  ]);
});

test("an undeclared phone, email or address is absent, never empty", () => {
  const bare = spec({ ...offices(NASHVILLE), seo_contract: { site_url: "acme.example" } });
  const documents = JSON.stringify([
    siteIdentityDocuments(bare),
    localBusinessDocuments(bare, content(VISIT)),
    serviceDocument(bare),
  ]);
  for (const absent of ["telephone", "email", "streetAddress", "postalCode", "geo", "opening"])
    assert.ok(!documents.includes(`"${absent}`), absent);
  assert.equal(siteSpecFromDomainSpec(bare).organization.email, undefined);
  assert.equal(
    siteSpecFromDomainSpec(
      spec({ seo_contract: { site_url: "acme.example", contact_email: "hi@acme.example" } }),
    ).organization.email,
    "hi@acme.example",
  );
});
