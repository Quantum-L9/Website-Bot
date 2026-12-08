// L9_META: layer=test, role=c11_concept_d_closure, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L1, witness W1
// (docs/campaigns/campaign-11-sce-gdr-02/lanes/L1-closure.md): the semantic closure
// inventory of Concept D. Every presentation decision carries exactly one class
// (meaningful / incidental / shell / unresolved) with its required fields, every
// evidence entry resolves in the pinned source, and the input digests equal the pins.
//
// The five Concept D HTML pages are vendored on main
// (tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz); the stylesheet,
// scripts, build tool and CONCEPT.md the inventory cites are vendored in
// closure/source/concept-d-sources.tar.gz (CTO answer D-19). Every evidence entry is
// checked against them on every run. When C11_CONCEPT_D_ARCHIVE names a copy of the
// original archive (Website-Bot #399 head 2363ed48), its sha256 and every pinned
// source digest are also checked against it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { parse } from "yaml";

const ROOT = resolve(import.meta.dirname, "../..");
const PACK = "docs/campaigns/campaign-11-sce-gdr-02";
const CLOSURE = `${PACK}/closure/concept-d-closure.yaml`;
const SUMMARY = `${PACK}/closure/concept-d-closure.md`;
const VENDORED = "tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz";
const PROVENANCE = "tests/fixtures/discoverability/concept-d/provenance.json";
const SOURCES = `${PACK}/closure/source/concept-d-sources.tar.gz`;

export const ASPECTS = [
  "composition",
  "hierarchy",
  "rhythm_spacing",
  "typography",
  "colour",
  "imagery_graphic",
  "motion_interaction",
  "responsive_behaviour",
  "navigation",
  "conversion_placement",
] as const;
export const CLASSES = ["meaningful", "incidental", "shell", "unresolved"] as const;
const ROUTES = ["site", "/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];
const ROUTE_FILES: Record<string, string> = {
  "/": "site/index.html",
  "/crm-transformation": "site/crm-transformation/index.html",
  "/revops": "site/revops/index.html",
  "/how-it-works": "site/how-it-works/index.html",
  "/contact": "site/contact/index.html",
};

interface Evidence {
  file: string;
  lines?: [number, number];
  match: string;
}
interface ClosureRecord {
  id: string;
  route: string;
  aspect: string;
  decision: string;
  evidence: Evidence[];
  class: string;
  reason: string;
  owner?: string;
  gap_type?: string;
  primitive?: string;
  covers?: string[];
}
interface ClosureDoc {
  schema: string;
  campaign: string;
  lane: string;
  witness: string;
  inputs: Record<string, Record<string, unknown>>;
  sources: Record<string, string>;
  aspects: string[];
  classes: string[];
  records: ClosureRecord[];
}

const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");
const escapeRegExp = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** Structural validation of the inventory. Returns every violation; empty means valid. */
export function validateClosure(doc: ClosureDoc): string[] {
  const errors: string[] = [];
  if (doc.schema !== "website-bot.concept-d-closure/v1") errors.push(`schema ${doc.schema}`);
  if (!Array.isArray(doc.records) || doc.records.length === 0) return [...errors, "no records"];
  const seen = new Set<string>();
  for (const [index, record] of doc.records.entries()) {
    const at = `${record?.id ?? `records[${index}]`}`;
    if (!nonEmpty(record.id)) errors.push(`${at}: id missing`);
    else if (seen.has(record.id)) errors.push(`${at}: duplicate id`);
    else seen.add(record.id);
    if (!ROUTES.includes(record.route)) errors.push(`${at}: route ${record.route}`);
    if (!(ASPECTS as readonly string[]).includes(record.aspect))
      errors.push(`${at}: aspect ${record.aspect}`);
    if (!nonEmpty(record.decision)) errors.push(`${at}: decision missing`);
    if (!(CLASSES as readonly string[]).includes(record.class)) {
      errors.push(`${at}: class missing or invalid (${String(record.class)})`);
    }
    if (!nonEmpty(record.reason)) errors.push(`${at}: reason missing`);
    if (record.class === "unresolved") {
      if (!nonEmpty(record.owner)) errors.push(`${at}: unresolved without owner`);
      if (!nonEmpty(record.gap_type)) errors.push(`${at}: unresolved without gap_type`);
    } else if (record.owner !== undefined || record.gap_type !== undefined) {
      errors.push(`${at}: owner/gap_type only belong to unresolved records`);
    }
    if (record.class === "meaningful" && !nonEmpty(record.primitive)) {
      errors.push(`${at}: meaningful without a candidate primitive`);
    }
    if (!Array.isArray(record.evidence) || record.evidence.length === 0) {
      errors.push(`${at}: evidence missing`);
      continue;
    }
    for (const evidence of record.evidence) {
      if (!nonEmpty(evidence.file)) errors.push(`${at}: evidence file missing`);
      else if (!(evidence.file in (doc.sources ?? {})))
        errors.push(`${at}: ${evidence.file} not pinned in sources`);
      if (!nonEmpty(evidence.match)) errors.push(`${at}: evidence match missing`);
      if (evidence.lines !== undefined) {
        const [a, b] = evidence.lines;
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a) {
          errors.push(`${at}: evidence lines ${JSON.stringify(evidence.lines)}`);
        }
      }
    }
  }
  return errors;
}

/** Returns the evidence entries whose `match` is not found in `files` (within `lines` when given). */
export function unresolvedEvidence(
  doc: ClosureDoc,
  files: Map<string, string>,
  only: (f: string) => boolean,
) {
  const misses: string[] = [];
  for (const record of doc.records) {
    for (const evidence of record.evidence) {
      if (!only(evidence.file)) continue;
      const text = files.get(evidence.file);
      if (text === undefined) {
        misses.push(`${record.id}: ${evidence.file} absent from source`);
        continue;
      }
      const scope = evidence.lines
        ? text
            .split("\n")
            .slice(evidence.lines[0] - 1, evidence.lines[1])
            .join("\n")
        : text;
      if (!scope.includes(evidence.match)) {
        misses.push(
          `${record.id}: ${evidence.file}${evidence.lines ? `:${evidence.lines.join("-")}` : ""} lacks ${JSON.stringify(evidence.match)}`,
        );
      }
    }
  }
  return misses;
}

/** Minimal ustar reader: regular files only, path -> bytes. No extraction to disk. */
function readTarGz(bytes: Buffer): Map<string, Buffer> {
  const tar = gunzipSync(bytes);
  const out = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start: number, length: number) =>
      header
        .subarray(start, start + length)
        .toString("utf8")
        .replace(/\0.*$/s, "");
    const name = field(0, 100);
    const prefix = field(345, 155);
    const size = Number.parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1);
    const path = prefix ? `${prefix}/${name}` : name;
    const body = offset + 512;
    if (type === "0" || type === "")
      out.set(path.replace(/^\.\//, ""), tar.subarray(body, body + size));
    offset = body + Math.ceil(size / 512) * 512;
  }
  return out;
}

const load = (): ClosureDoc => parse(readFileSync(resolve(ROOT, CLOSURE), "utf8")) as ClosureDoc;

function vendoredSite(): Map<string, Buffer> {
  return readTarGz(readFileSync(resolve(ROOT, VENDORED)));
}
const asText = (files: Map<string, Buffer>): Map<string, string> =>
  new Map([...files].map(([path, bytes]) => [path, bytes.toString("utf8")]));

test("the inventory parses and every record is fully classified", () => {
  const doc = load();
  assert.equal(doc.campaign, "wb-c11-sce-gdr-02");
  assert.equal(doc.lane, "L1");
  assert.equal(doc.witness, "W1");
  assert.deepEqual(doc.aspects, [...ASPECTS]);
  assert.deepEqual(doc.classes, [...CLASSES]);
  assert.deepEqual(validateClosure(doc), []);
  for (const cls of CLASSES) {
    assert.ok(
      doc.records.some((r) => r.class === cls),
      `no ${cls} record`,
    );
  }
});

test("a record without a classification, or with an unknown one, is rejected", () => {
  const doc = load();
  const strip = structuredClone(doc);
  delete (strip.records[0] as Partial<ClosureRecord>).class;
  assert.ok(
    validateClosure(strip).some((e) => e.startsWith(`${doc.records[0].id}: class missing`)),
    "missing class must be reported",
  );
  const bogus = structuredClone(doc);
  bogus.records[1].class = "probably-fine";
  assert.ok(validateClosure(bogus).some((e) => e.includes("class missing or invalid")));
  const orphan = structuredClone(doc);
  const unresolved = orphan.records.find((r) => r.class === "unresolved");
  assert.ok(unresolved);
  delete unresolved.owner;
  assert.ok(validateClosure(orphan).some((e) => e.endsWith("unresolved without owner")));
  const silent = structuredClone(doc);
  silent.records[2].reason = "";
  assert.ok(validateClosure(silent).some((e) => e.endsWith("reason missing")));
});

test("input digests equal the campaign pins and the repository files", () => {
  const doc = load();
  const campaign = parse(readFileSync(resolve(ROOT, `${PACK}/CAMPAIGN.yaml`), "utf8")) as {
    sources: { concept_d_source: Record<string, unknown> };
  };
  const pin = campaign.sources.concept_d_source;
  const src = doc.inputs.concept_d_source;
  for (const key of ["pull_request", "head", "path", "sha256"])
    assert.equal(src[key], pin[key], key);

  const local = {
    ...doc.inputs.vendored_on_main,
    ...doc.inputs.qap_domain_and_content,
    ...doc.inputs.current_realization,
  } as Record<string, string>;
  assert.ok(Object.keys(local).length >= 6);
  for (const [path, digest] of Object.entries(local)) {
    assert.equal(`sha256:${sha256(readFileSync(resolve(ROOT, path)))}`, digest, path);
  }

  const provenance = JSON.parse(readFileSync(resolve(ROOT, PROVENANCE), "utf8")) as {
    source_archive: { sha256: string; head: string };
    files: Record<string, string>;
  };
  assert.equal(provenance.source_archive.sha256, pin.sha256);
  assert.equal(provenance.source_archive.head, pin.head);
  for (const [path, digest] of Object.entries(provenance.files)) {
    assert.equal(
      doc.sources[path],
      `sha256:${digest}`,
      `${path} pin differs from the vendored provenance`,
    );
  }
});

test("HTML evidence resolves in the vendored Concept D pages, whose digests equal the pins", () => {
  const doc = load();
  const site = vendoredSite();
  for (const path of Object.values(ROUTE_FILES)) {
    const bytes = site.get(path);
    assert.ok(bytes !== undefined, `${path} missing from ${VENDORED}`);
    assert.equal(`sha256:${sha256(bytes)}`, doc.sources[path], path);
  }
  const html = asText(site);
  assert.deepEqual(
    unresolvedEvidence(doc, html, (f) => f.endsWith(".html")),
    [],
  );
});

test("every section, the dock and the footer of every route is accounted for by a record", () => {
  const doc = load();
  const html = asText(vendoredSite());
  const cited = doc.records
    .flatMap((r) => [...r.evidence.map((e) => e.match), ...(r.covers ?? [])])
    .join("\n");
  const generic = new Set(["hero-route", "scene"]);
  const omitted: string[] = [];
  for (const [route, path] of Object.entries(ROUTE_FILES)) {
    const text = html.get(path) ?? "";
    const classes = [...text.matchAll(/<(?:section|nav|footer)\b[^>]*\bclass="([^"]+)"/g)].flatMap(
      (m) => m[1].split(/\s+/),
    );
    assert.ok(classes.length >= 3, `${path}: no sections found`);
    for (const token of classes) {
      if (generic.has(token)) continue;
      const pattern = new RegExp(`(?<![\\w-])${escapeRegExp(token)}(?![\\w-])`);
      if (!pattern.test(cited)) omitted.push(`${route}: .${token}`);
    }
  }
  assert.deepEqual(omitted, [], "Concept D sections with no inventory record");
});

test("non-HTML evidence resolves in the vendored Concept D sources, whose digests equal the pins", () => {
  const doc = load();
  const vendored = readTarGz(readFileSync(resolve(ROOT, SOURCES)));
  const html = vendoredSite();
  for (const [path, digest] of Object.entries(doc.sources)) {
    const body = path.endsWith(".html") ? html.get(path) : vendored.get(path);
    assert.ok(body !== undefined, `${path} is not vendored`);
    assert.equal(`sha256:${sha256(body)}`, digest, path);
  }
  assert.deepEqual(
    [...vendored.keys()].filter((path) => !(path in doc.sources)),
    [],
    "unpinned vendored file",
  );
  assert.deepEqual(
    unresolvedEvidence(doc, asText(vendored), (f) => !f.endsWith(".html")),
    [],
  );

  // Optional cross-check against the original archive (#399 head 2363ed48), when a copy is supplied.
  const archive = process.env.C11_CONCEPT_D_ARCHIVE;
  if (!archive) return;
  assert.ok(existsSync(archive), `${archive} does not exist`);
  const bytes = readFileSync(archive);
  assert.equal(sha256(bytes), doc.inputs.concept_d_source.sha256);
  const subtree = String(doc.inputs.concept_d_source.subtree);
  const original = new Map<string, Buffer>();
  for (const [path, body] of readTarGz(bytes)) {
    if (path.startsWith(subtree)) original.set(path.slice(subtree.length), body);
  }
  for (const [path, digest] of Object.entries(doc.sources)) {
    const body = original.get(path);
    assert.ok(body !== undefined, `${path} missing from the archive`);
    assert.equal(`sha256:${sha256(body)}`, digest, path);
  }
});

test("the human summary states the same counts as the inventory", () => {
  const doc = load();
  const summary = readFileSync(resolve(ROOT, SUMMARY), "utf8");
  assert.match(summary, new RegExp(`\\b${doc.records.length} records\\b`));
  for (const cls of CLASSES) {
    const n = doc.records.filter((r) => r.class === cls).length;
    assert.match(summary, new RegExp(`\\| ${cls} \\| ${n} \\|`), `${cls} count`);
  }
  for (const record of doc.records.filter((r) => r.class === "unresolved")) {
    assert.ok(summary.includes(record.id), `${record.id} missing from the summary`);
  }
});
