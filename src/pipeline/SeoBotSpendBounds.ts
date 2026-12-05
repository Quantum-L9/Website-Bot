// L9_META: layer=pipeline, role=seo_bot_spend_bounds, status=active, version=2.0.0
//
// SEO-Bot's published per-leg worst case (config/seo-bot-spend-bounds.json,
// mirrored from SEO-Bot #214 docs/campaign-10/BUILD_ECONOMICS_SPEC.md and
// BUILD_ECONOMICS_EVIDENCE.md), never a literal. Website-Bot admits each
// SEO-Bot leg at that leg's bound before it is sent, and sends SEO-Bot the
// cumulative admitted allowance as x-l9-build-ceiling-usd (SpendLedger).
//
//   DeepSeek dispatch profile =
//     dispatches × ((prompt_kb × bytes_per_kb + chat_template_tokens) × input_per_mtok
//                   + output_tokens × output_per_mtok) / 1e6
//
// SEO-Bot reserves a prompt at its UTF-8 byte length (a token is at least one
// byte) plus the chat-template tokens, and output at the full output cap, with
// every repair and transport retry spent. Per leg:
//
//   competitive_landscape = serp_calls × SERP price
//   seo_content_blueprint = global intent + one batch per 4 routes
//                           (+ the remainder batch) + donor page fetches
//   structured_content    = routes × (generation + content validation)
//   preflight             = 0 (no provider call; never admitted)
//
// For five routes the legs sum to SEO-Bot's published $8.7016.

import { readFileSync } from "node:fs";
import { BuildError } from "./BuildError.js";
import type { SeoBotLeg } from "./evidence/BuildEconomics.js";

export const SEO_BOT_SPEND_BOUNDS_SCHEMA = "website-bot.seo-bot-spend-bounds/v2" as const;

export interface SeoBotDispatchProfile {
  dispatches: number;
  prompt_kb: number;
  output_tokens: number;
}

export interface SeoBotSpendBounds {
  schema: typeof SEO_BOT_SPEND_BOUNDS_SCHEMA;
  source: {
    repository: string;
    pull_request: number;
    head: string;
    published_worst_case_usd: {
      five_route_build_with_landscape: number;
      five_route_build_without_landscape: number;
    };
  };
  model: string;
  input_per_mtok: number;
  output_per_mtok: number;
  chat_template_tokens_per_dispatch: number;
  bytes_per_kb: number;
  dataforseo: {
    serp_live_advanced_depth_20_usd: number;
    on_page_instant_page_usd: number;
  };
  legs: {
    competitive_landscape: { serp_calls: number };
    seo_content_blueprint: {
      global_intent: SeoBotDispatchProfile;
      full_batch: SeoBotDispatchProfile & { routes: number };
      single_route_batch: SeoBotDispatchProfile & { routes: number };
      donor_page_fetches: number;
    };
    structured_content: { per_route: Array<SeoBotDispatchProfile & { stage: string }> };
  };
}

function fail(message: string): never {
  throw new Error(`SEO-Bot spend bounds ${message}`);
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(`${path} must be an object`);
  return value as Record<string, unknown>;
}

function amount(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    fail(`${path} must be a non-negative number`);
  return value;
}

function profile(value: unknown, path: string): void {
  const entry = object(value, path);
  for (const key of ["dispatches", "prompt_kb", "output_tokens"])
    amount(entry[key], `${path}.${key}`);
}

/** Validate the bounds document; a malformed one is a hard error, never a default. */
export function parseSeoBotSpendBounds(value: unknown): SeoBotSpendBounds {
  const bounds = object(value, "document");
  if (bounds.schema !== SEO_BOT_SPEND_BOUNDS_SCHEMA)
    fail(`schema must be ${SEO_BOT_SPEND_BOUNDS_SCHEMA}`);
  if (typeof bounds.model !== "string" || bounds.model === "") fail("model is missing");
  const source = object(bounds.source, "source");
  if (typeof source.head !== "string" || !/^[0-9a-f]{40}$/.test(source.head))
    fail("source.head must be SEO-Bot's full commit id");
  const published = object(source.published_worst_case_usd, "source.published_worst_case_usd");
  amount(published.five_route_build_with_landscape, "published five_route_build_with_landscape");
  amount(
    published.five_route_build_without_landscape,
    "published five_route_build_without_landscape",
  );
  for (const key of [
    "input_per_mtok",
    "output_per_mtok",
    "chat_template_tokens_per_dispatch",
    "bytes_per_kb",
  ])
    amount(bounds[key], key);
  const dataforseo = object(bounds.dataforseo, "dataforseo");
  amount(dataforseo.serp_live_advanced_depth_20_usd, "dataforseo.serp_live_advanced_depth_20_usd");
  amount(dataforseo.on_page_instant_page_usd, "dataforseo.on_page_instant_page_usd");
  const legs = object(bounds.legs, "legs");
  amount(object(legs.competitive_landscape, "legs.competitive_landscape").serp_calls, "serp_calls");
  const blueprint = object(legs.seo_content_blueprint, "legs.seo_content_blueprint");
  profile(blueprint.global_intent, "legs.seo_content_blueprint.global_intent");
  profile(blueprint.full_batch, "legs.seo_content_blueprint.full_batch");
  profile(blueprint.single_route_batch, "legs.seo_content_blueprint.single_route_batch");
  const fullRoutes = object(blueprint.full_batch, "full_batch").routes;
  if (typeof fullRoutes !== "number" || !Number.isInteger(fullRoutes) || fullRoutes < 1)
    fail("legs.seo_content_blueprint.full_batch.routes must be a positive integer");
  amount(blueprint.donor_page_fetches, "legs.seo_content_blueprint.donor_page_fetches");
  const perRoute = object(legs.structured_content, "legs.structured_content").per_route;
  if (!Array.isArray(perRoute) || perRoute.length === 0)
    fail("legs.structured_content.per_route must list the per-route stages");
  for (const [index, entry] of perRoute.entries())
    profile(entry, `legs.structured_content.per_route[${index}]`);
  return bounds as unknown as SeoBotSpendBounds;
}

const BOUNDS_FILE = new URL("../../config/seo-bot-spend-bounds.json", import.meta.url);

export function loadSeoBotSpendBounds(): SeoBotSpendBounds {
  return parseSeoBotSpendBounds(JSON.parse(readFileSync(BOUNDS_FILE, "utf-8")));
}

function round(usd: number): number {
  return Math.round(usd * 1e6) / 1e6;
}

/** SEO-Bot's reservation for every dispatch of one DeepSeek call profile, in USD. */
function dispatchProfileUsd(bounds: SeoBotSpendBounds, entry: SeoBotDispatchProfile): number {
  const inputTokens =
    entry.prompt_kb * bounds.bytes_per_kb + bounds.chat_template_tokens_per_dispatch;
  const perDispatch =
    (inputTokens * bounds.input_per_mtok + entry.output_tokens * bounds.output_per_mtok) /
    1_000_000;
  return entry.dispatches * perDispatch;
}

/**
 * The blueprint's last, partial batch of `remainder` routes. A remainder of one
 * route is the published single-route batch; a larger remainder is reserved at
 * the full batch, the larger published bound.
 */
function remainderBatchUsd(bounds: SeoBotSpendBounds, remainder: number): number {
  const blueprint = bounds.legs.seo_content_blueprint;
  if (remainder === 0) return 0;
  if (remainder <= blueprint.single_route_batch.routes)
    return dispatchProfileUsd(bounds, blueprint.single_route_batch);
  return dispatchProfileUsd(bounds, blueprint.full_batch);
}

/** Leg names SEO-Bot publishes a bound for: the admitted legs plus preflight. */
export type SeoBotBoundedLeg = SeoBotLeg | "preflight";

/**
 * SEO-Bot's published worst case for one leg of a build with `routes` routes,
 * in USD (rounded to the micro-dollar). The landscape and preflight do not
 * depend on the route count.
 */
export function seoBotLegUpperBoundUsd(
  bounds: SeoBotSpendBounds,
  leg: SeoBotBoundedLeg,
  routes: number,
): number {
  if (!Number.isInteger(routes) || routes < 0)
    throw new Error(`SEO-Bot leg bound needs a non-negative route count, got ${routes}`);
  if (leg === "preflight") return 0;
  if (leg === "competitive_landscape")
    return round(
      bounds.legs.competitive_landscape.serp_calls *
        bounds.dataforseo.serp_live_advanced_depth_20_usd,
    );
  if (leg === "seo_content_blueprint") {
    const blueprint = bounds.legs.seo_content_blueprint;
    const fullBatches = Math.floor(routes / blueprint.full_batch.routes);
    const remainder = routes % blueprint.full_batch.routes;
    const remainderBatch = remainderBatchUsd(bounds, remainder);
    return round(
      dispatchProfileUsd(bounds, blueprint.global_intent) +
        fullBatches * dispatchProfileUsd(bounds, blueprint.full_batch) +
        remainderBatch +
        blueprint.donor_page_fetches * bounds.dataforseo.on_page_instant_page_usd,
    );
  }
  const perRoute = bounds.legs.structured_content.per_route.reduce(
    (sum, entry) => sum + dispatchProfileUsd(bounds, entry),
    0,
  );
  return round(routes * perRoute);
}

/** How each leg's reservation is computed, for the report and the docs. */
export function describeSeoBotReservation(bounds: SeoBotSpendBounds, routes = 5): string {
  const legs: SeoBotLeg[] = [
    "competitive_landscape",
    "seo_content_blueprint",
    "structured_content",
  ];
  const parts = legs.map(
    (leg) => `${leg} $${seoBotLegUpperBoundUsd(bounds, leg, routes).toFixed(4)}`,
  );
  return (
    `per-leg worst case for ${routes} routes (SEO-Bot #${bounds.source.pull_request} @ ` +
    `${bounds.source.head.slice(0, 7)}, ${bounds.model} at $${bounds.input_per_mtok}/$${bounds.output_per_mtok} per Mtok): ` +
    `${parts.join(", ")}; the ceiling sent to SEO-Bot is the cumulative admitted sum`
  );
}

/**
 * The x-l9-build-ceiling-usd value for a cumulative admitted allowance:
 * truncated (never rounded up) to 4 decimal places, so it never exceeds what
 * was admitted. The 1e-6 guard only absorbs binary floating-point error at a
 * micro-dollar amount the ledger already rounds to. An allowance that
 * truncates to zero cannot be expressed and is refused, never sent as 0.
 */
export function formatBuildCeilingUsd(allowanceUsd: number): string {
  const truncated = Math.floor(allowanceUsd * 10_000 + 1e-6) / 10_000;
  if (!Number.isFinite(truncated) || truncated <= 0)
    throw new BuildError(
      "VALIDATION_FAILED",
      `SEO-Bot build ceiling must be a positive USD amount with at most 4 decimal places (allowance ${allowanceUsd})`,
    );
  let value = truncated.toFixed(4);
  while (value.endsWith("0")) value = value.slice(0, -1);
  return value.endsWith(".") ? value.slice(0, -1) : value;
}
