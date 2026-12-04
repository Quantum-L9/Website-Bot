// L9_META: layer=discoverability, role=check_contract, status=active, version=1.0.0
//
// The governing criteria for discoverability. The contract file is data owned
// by this repository and consumed by SEO-Bot; nothing here derives a criterion
// from the site being judged (L9-CORRECTNESS-001).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CHECK_CONTRACT_SCHEMA = "l9.discoverability-check-contract/v1";

export const DEFAULT_CHECK_CONTRACT_PATH = fileURLToPath(
  new URL("../../contracts/discoverability_check_contract.json", import.meta.url),
);

export type CheckScope = "site" | "page";
export type SourceMode = "directory" | "url";

export interface DiscoverabilityCheck {
  id: string;
  class: string;
  scope: CheckScope;
  modes: SourceMode[];
  requirement: string;
  rejects: string[];
}

export interface ContractCrawler {
  token: string;
  operator: string;
  kind: "search" | "ai";
}

export interface DiscoverabilityContract {
  schema: typeof CHECK_CONTRACT_SCHEMA;
  version: string;
  owner: string;
  crawlers: ContractCrawler[];
  jsonld: {
    required_types: string[];
    organization_types: string[];
    fact_properties: string[];
  };
  thresholds: { min_body_text_chars: number };
  protected_statuses: number[];
  checks: DiscoverabilityCheck[];
}

export interface LoadedCheckContract {
  contract: DiscoverabilityContract;
  sha256: string;
  path: string;
}

function assertContract(value: unknown, path: string): asserts value is DiscoverabilityContract {
  const candidate = value as Partial<DiscoverabilityContract> | null;
  const problems: string[] = [];
  if (candidate?.schema !== CHECK_CONTRACT_SCHEMA) problems.push("schema");
  if (!Array.isArray(candidate?.crawlers) || candidate.crawlers.length === 0)
    problems.push("crawlers");
  if (!Array.isArray(candidate?.checks) || candidate.checks.length === 0) problems.push("checks");
  if (!Array.isArray(candidate?.protected_statuses)) problems.push("protected_statuses");
  if (typeof candidate?.thresholds?.min_body_text_chars !== "number") problems.push("thresholds");
  if (!Array.isArray(candidate?.jsonld?.required_types)) problems.push("jsonld");
  for (const check of candidate?.checks ?? []) {
    const modes = new Set(check.modes);
    if (!modes.has("directory") || !modes.has("url")) problems.push(`checks.${check.id}.modes`);
  }
  if (problems.length)
    throw new Error(`discoverability check contract ${path} is invalid: ${problems.join(", ")}`);
}

export function loadCheckContract(path = DEFAULT_CHECK_CONTRACT_PATH): LoadedCheckContract {
  const raw = readFileSync(path);
  const parsed: unknown = JSON.parse(raw.toString("utf-8"));
  assertContract(parsed, path);
  return {
    contract: parsed,
    sha256: createHash("sha256").update(raw).digest("hex"),
    path,
  };
}

export function contractCheckIds(contract: DiscoverabilityContract): string[] {
  return contract.checks.map((check) => check.id);
}
