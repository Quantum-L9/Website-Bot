// L9_META: layer=pipeline, role=seo_bot_spend_bounds, status=active, version=1.0.0
//
// The reservation Website-Bot requires to remain under the build cap before
// it requests an SEO-Bot leg, derived from SEO-Bot's own per-provider-call
// bounds (config/seo-bot-spend-bounds.json), never a literal:
//
//   one call   = (assumed_max_input_tokens × input_per_mtok
//                 + max_output_tokens × output_per_mtok) / 1e6
//   reservation = one call × (1 + max_schema_repairs) × (1 + max_transport_retries)
//
// That is the worst case of ONE SEO-Bot provider call (every dispatch of it,
// repair and transport retries included, at the output ceiling). A leg makes
// several calls (a blueprint batch per four routes, a draft, a possible
// content repair and a judge per route), so this bounds the first call of the
// next leg, not the whole leg: reserving a five-route structured-content leg
// at its full worst case would exceed the default $10 cap before any spend.
// Spend inside a leg that is already in flight stays bounded only by
// SEO-Bot's own ceilings (docs/BUILD_ECONOMICS.md).

import { readFileSync } from "node:fs";

export const SEO_BOT_SPEND_BOUNDS_SCHEMA = "website-bot.seo-bot-spend-bounds/v1" as const;

export interface SeoBotSpendBounds {
  schema: typeof SEO_BOT_SPEND_BOUNDS_SCHEMA;
  model: string;
  input_per_mtok: number;
  output_per_mtok: number;
  max_output_tokens: number;
  assumed_max_input_tokens: number;
  max_schema_repairs: number;
  max_transport_retries: number;
}

const NUMERIC_FIELDS = [
  "input_per_mtok",
  "output_per_mtok",
  "max_output_tokens",
  "assumed_max_input_tokens",
  "max_schema_repairs",
  "max_transport_retries",
] as const;

/** Validate the bounds document; a malformed one is a hard error, never a default. */
export function parseSeoBotSpendBounds(value: unknown): SeoBotSpendBounds {
  if (!value || typeof value !== "object")
    throw new Error("SEO-Bot spend bounds must be an object");
  const bounds = value as Partial<SeoBotSpendBounds>;
  if (bounds.schema !== SEO_BOT_SPEND_BOUNDS_SCHEMA)
    throw new Error(`SEO-Bot spend bounds schema must be ${SEO_BOT_SPEND_BOUNDS_SCHEMA}`);
  if (typeof bounds.model !== "string" || bounds.model === "")
    throw new Error("SEO-Bot spend bounds model is missing");
  for (const key of NUMERIC_FIELDS) {
    const field = bounds[key];
    if (typeof field !== "number" || !Number.isFinite(field) || field < 0)
      throw new Error(`SEO-Bot spend bounds ${key} must be a non-negative number`);
  }
  return bounds as SeoBotSpendBounds;
}

const BOUNDS_FILE = new URL("../../config/seo-bot-spend-bounds.json", import.meta.url);

export function loadSeoBotSpendBounds(): SeoBotSpendBounds {
  return parseSeoBotSpendBounds(JSON.parse(readFileSync(BOUNDS_FILE, "utf-8")));
}

/** The worst case of one SEO-Bot provider call, in USD. */
export function seoBotCallUpperBoundUsd(bounds: SeoBotSpendBounds): number {
  const dispatch =
    (bounds.assumed_max_input_tokens * bounds.input_per_mtok +
      bounds.max_output_tokens * bounds.output_per_mtok) /
    1_000_000;
  const dispatches = (1 + bounds.max_schema_repairs) * (1 + bounds.max_transport_retries);
  return Math.round(dispatch * dispatches * 1e6) / 1e6;
}

/** How the reservation was computed, for the report and the docs. */
export function describeSeoBotReservation(bounds: SeoBotSpendBounds): string {
  return (
    `$${seoBotCallUpperBoundUsd(bounds).toFixed(4)} = one worst-case SEO-Bot ${bounds.model} call: ` +
    `(${bounds.assumed_max_input_tokens} input tokens × $${bounds.input_per_mtok}/M + ` +
    `${bounds.max_output_tokens} output tokens × $${bounds.output_per_mtok}/M) × ` +
    `${1 + bounds.max_schema_repairs} (initial + ${bounds.max_schema_repairs} schema repair) × ` +
    `${1 + bounds.max_transport_retries} (first try + ${bounds.max_transport_retries} transport retries)`
  );
}
