// L9_META: layer=realization, role=site_product_source, status=active, version=1.0.0
//
// WB-SCE-CANONICAL-REALIZATION-01 (WB-01): the site as a product the L9 semantic compiler can build
// from its three canonical roots (product topology, repository spec, workflow spec), for any client.
//
// Nothing here is new semantics. A compile request already states every document the site reads and
// every file it ships; this module restates those facts where the canonical compiler reads them:
//
//   site-realization.yaml   the request's inputs, outputs and public routes: the one document
//                           `l9.binding/astro-static-website@2` reads
//   product-topology.yaml   what the site is, from the DomainSpec the request pins
//   repository-spec.yaml    binds both by digest
//   workflow-spec.yaml      the same for every site
//
// What every site shares is in semantic/site-product/. A fact the DomainSpec does not state is a
// typed failure or stays out; it is never made up. The same request gives the same bytes.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, resolve } from "node:path";
import { parse, stringify } from "yaml";
import type { DomainSpec } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { sha256File, sha256Text } from "../services/hashing.js";

export const SITE_REALIZATION_SCHEMA = "website-bot.site-realization/v1";
export const SITE_REALIZATION_FILE = "site-realization.yaml";
export const SITE_BINDING = "l9.binding/astro-static-website@2";
const SHARED_ROOTS = "semantic/site-product";
const OWNER = "Quantum-L9/Website-Bot";

interface Pin {
  path: string;
  digest: string;
}

/** The parts of a compile request a site is built from. */
export interface SiteRequest {
  semantic_spec: Pin & { ref: string; revision: string };
  semantic_inputs?: Array<Pin & { ref: string; revision?: string; semantic_owner?: string }>;
  outputs: Array<{ id: string; path: string; template?: Pin; asset?: Pin; values?: unknown }>;
}

export interface SiteRoute {
  path: string;
  output: string;
}

export interface SiteProduct {
  productRef: string;
  /** Coordinate and digest of the site realization contract. */
  contract: { ref: string; digest: string };
  routes: SiteRoute[];
  /** The generated documents, by path in the source root. */
  documents: Record<string, string>;
  /** Files the contract pins, copied unchanged to the same path in the source root. */
  pinned: Pin[];
}

const fail = (message: string): never => {
  throw new BuildError("COMPILER_REALIZATION_FAILED", `site product: ${message}`);
};
const digestText = (text: string) => `sha256:${sha256Text(text)}`;
const yaml = (document: unknown) => stringify(document, { aliasDuplicateObjects: false });

/** The path Astro serves a file under src/pages at; undefined for a file that serves none. */
export function servedPath(path: string): string | undefined {
  if (!path.startsWith("src/pages/")) return undefined;
  const { dir, name, ext } = posix.parse(path.slice("src/pages/".length));
  if (![".astro", ".md", ".mdx", ".html", ".ts", ".js"].includes(ext)) return undefined;
  const parts = [...dir.split("/").filter(Boolean), name];
  if (parts.some((part) => part.startsWith("_"))) return undefined;
  return `/${(name === "index" ? parts.slice(0, -1) : parts).join("/")}`;
}

/** `$root` is a compile request's name for its DomainSpec; the contract names every input by ref. */
function selectingByRef(value: unknown, rootRef: string): unknown {
  if (Array.isArray(value)) return value.map((item) => selectingByRef(item, rootRef));
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value);
  if (entries.length === 1 && entries[0]?.[0] === "$literal") return value;
  if (entries.length === 1 && entries[0]?.[0] === "$select") {
    const select = entries[0][1] as { source?: string };
    return { $select: select.source === "$root" ? { ...select, source: rootRef } : select };
  }
  return Object.fromEntries(entries.map(([key, item]) => [key, selectingByRef(item, rootRef)]));
}

/** Every route the DomainSpec declares has its page, and every served file is a declared route. */
function siteRoutes(request: SiteRequest, domain: DomainSpec): SiteRoute[] {
  const routes = request.outputs.flatMap((output) => {
    const path = servedPath(output.path);
    return path === undefined ? [] : [{ path, output: output.id }];
  });
  const served = new Set(routes.map((route) => route.path));
  const missing = domain.routes
    .map(({ slug }) => slug.replace(/(?<=.)\/$/, ""))
    .filter((slug) => !served.has(slug));
  if (missing.length > 0) fail(`the DomainSpec declares ${missing.join(", ")} without a page`);
  return routes;
}

function siteContract(request: SiteRequest, routes: SiteRoute[]) {
  const spec = request.semantic_spec;
  const inputs = [{ ...spec, semantic_owner: OWNER }, ...(request.semantic_inputs ?? [])];
  return {
    schema: SITE_REALIZATION_SCHEMA,
    semantic_inputs: inputs.map(({ ref, path, revision, semantic_owner, digest }) => {
      if (!revision || !semantic_owner) fail(`${ref} names no revision or no semantic owner`);
      return { ref, path, revision, semantic_owner, digest };
    }),
    outputs: request.outputs.map(({ id, path, template, asset, values }) => ({
      id,
      path,
      ...(template ? { template } : {}),
      ...(asset ? { asset } : {}),
      ...(values === undefined ? {} : { values: selectingByRef(values, spec.ref) }),
    })),
    routes,
  };
}

// biome-ignore lint/suspicious/noExplicitAny: the shared roots are open YAML documents
type Root = Record<string, any>;

function sharedRoot(workspaceRoot: string, name: string): Root {
  return parse(readFileSync(resolve(workspaceRoot, SHARED_ROOTS, `${name}.yaml`), "utf-8"));
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;

/** The site a compile request states, as canonical product sources. Reads only pinned files. */
export function siteProduct(request: SiteRequest, workspaceRoot: string): SiteProduct {
  const specFile = resolve(workspaceRoot, request.semantic_spec.path);
  if (`sha256:${sha256File(specFile)}` !== request.semantic_spec.digest)
    fail(`${request.semantic_spec.path} is not the DomainSpec the request pins`);
  const domain = (parse(readFileSync(specFile, "utf-8")) as { body: DomainSpec }).body;
  const client = domain.client_id;
  const facts = domain.business_facts ?? {};
  const statement =
    text(facts.core_offer) ??
    text(facts.brand_positioning) ??
    fail("the DomainSpec states neither business_facts.core_offer nor brand_positioning");
  const siteUrl = text(domain.seo_contract?.site_url) ?? fail("the DomainSpec states no site_url");
  const origin = /^[a-z][a-z0-9+.-]*:/i.test(siteUrl) ? siteUrl : `https://${siteUrl}`;

  const productRef = `website-bot.site/${client}`;
  const capability = `${productRef}.capability/public-site`;
  const contractRef = `${productRef}.contract/site-realization@1`;
  const specRevision = request.semantic_spec.revision;
  const specSource = `${request.semantic_spec.ref}@${specRevision}`;
  const routes = siteRoutes(request, domain);
  const contractText = yaml(siteContract(request, routes));
  const contract = { ref: contractRef, digest: digestText(contractText) };
  const foreign = (request.semantic_inputs ?? []).filter((i) => i.semantic_owner !== OWNER);

  const topology = sharedRoot(workspaceRoot, "product-topology");
  Object.assign(topology.product, {
    id: productRef,
    name: domain.business_name,
    versioning_family: productRef,
  });
  topology.identity.semantic_scope = client;
  topology.identity.dimensions.product.identity_ref = productRef;
  topology.identity.dimensions.release.identity_ref = `${productRef}.release`;
  Object.assign(topology.purpose, {
    statement,
    capability_refs: [capability],
    primary_responsibility: text(facts.primary_value) ?? statement,
    objectives: domain.routes.flatMap((route) => text(route.purpose) ?? []),
  });
  topology.boundary.owns = [
    `the DomainSpec and presentation of ${client}`,
    `the public routes ${domain.routes.map((route) => route.slug).join(", ")}`,
  ];
  topology.boundary.does_not_own.push(
    ...foreign.map((i) => `${i.ref}, owned by ${i.semantic_owner}`),
  );
  topology.requirements.hard_constraints.push(
    ...(domain.content_guardrails?.forbidden_claims ?? []),
    ...(domain.value_proposition?.boundaries ?? []),
  );
  Object.assign(topology.capabilities.provides[0], {
    id: capability,
    semantic_scope: client,
    purpose: `Present ${domain.business_name} on the public routes of ${origin}.`,
    capability_ref: capability,
    contract_refs: [contractRef],
  });
  topology.consumption.public_entry_modes = [origin];
  topology.contracts.public = [contractRef];
  topology.contracts.consumed = foreign.map((input) => input.ref);
  Object.assign(topology.provenance, {
    source_revision: specRevision,
    source_refs: [specSource],
    current_revision: `${productRef}/product-topology@${specRevision}`,
  });
  topology.unknowns.non_material = (domain.wom_flags ?? []).map(
    (flag) => `DomainSpec wom_flags ${flag.key}: ${flag.value}`,
  );
  const topologyText = yaml(topology);
  const topologyDigest = digestText(topologyText);

  const repository = sharedRoot(workspaceRoot, "repository-spec");
  repository.product_binding.product_ref = productRef;
  Object.assign(repository.product_binding.topology, {
    revision_ref: topology.provenance.current_revision,
    digest: topologyDigest,
  });
  Object.assign(repository.source_surfaces.authoritative.domain[0], {
    coordinate: contractRef,
    digest: contract.digest,
  });
  repository.capabilities.expected_product_capability_refs = [capability];
  Object.assign(repository.provenance, {
    source_revision: specRevision,
    product_topology_digest: topologyDigest,
    current_revision: `${productRef}/repository-spec@${contract.digest}`,
  });

  const workflow = sharedRoot(workspaceRoot, "workflow-spec");
  Object.assign(workflow.workflow, {
    id: `website-bot.workflow/${client}-site-realization`,
    name: `${client} site realization`,
    product_ref: productRef,
  });
  Object.assign(workflow.inputs.required.site_realization_contract, contract);
  Object.assign(workflow.provenance, {
    source_revision: specRevision,
    source_refs: [specSource],
    current_revision: `${productRef}/workflow-spec@${contract.digest}`,
  });

  const pins = [
    request.semantic_spec,
    ...(request.semantic_inputs ?? []),
    ...request.outputs.map(
      (output) => output.template ?? output.asset ?? fail(`output ${output.id} pins no file`),
    ),
  ];
  const pinned = [...new Map(pins.map(({ path, digest }) => [path, { path, digest }])).values()];
  return {
    productRef,
    contract,
    routes,
    documents: {
      [SITE_REALIZATION_FILE]: contractText,
      "product-topology.yaml": topologyText,
      "repository-spec.yaml": yaml(repository),
      "workflow-spec.yaml": yaml(workflow),
    },
    pinned,
  };
}

/** Writes the complete source root the compiler reads; `directory` must be new or empty. */
export function writeSiteProduct(
  product: SiteProduct,
  workspaceRoot: string,
  directory: string,
): void {
  for (const pin of product.pinned) {
    if (isAbsolute(pin.path) || pin.path.split(/[\\/]/).includes(".."))
      fail(`${pin.path} is outside the workspace`);
    const from = resolve(workspaceRoot, pin.path);
    if (`sha256:${sha256File(from)}` !== pin.digest)
      fail(`${pin.path} is not the file the request pins`);
    const to = join(directory, pin.path);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  mkdirSync(directory, { recursive: true });
  for (const [name, content] of Object.entries(product.documents))
    writeFileSync(join(directory, name), content, "utf-8");
}
