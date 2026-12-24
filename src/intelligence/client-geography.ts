// L9_META: layer=intelligence, role=client_geography, status=active, version=1.0.0
//
// The client's geography as the operator declared it in the DomainSpec, in the
// shape bot-interop owns (`l9.client-geography/v1`). One mapping, read by the
// handoff to SEO-Bot, by the market of the competitive research and by the SEO
// baseline, so the three cannot disagree about where a client does business.
//
// Declared facts only. A service area is never an office, a place whose state is
// not stated keeps none, and a value that is not understood is named in a warning
// and left out.

import {
  assertClientGeographyV1,
  CLIENT_GEOGRAPHY_LIMITS,
  CLIENT_GEOGRAPHY_SCHEMA,
  type ClientGeographyV1,
  type DeclaredCity,
  type DeclaredServiceArea,
  parseDeclaredCity,
  primaryMarket,
  SERVICE_AREA_MODELS,
  type ServiceAreaModel,
  usStateCode,
} from "@quantum-l9/bot-interop";
import { createModuleLogger } from "../core/logger.js";
import type { DomainSpec } from "../pipeline/BuildContext.js";

const logger = createModuleLogger("intelligence:client-geography");

export interface ClientGeographyReading {
  geography: ClientGeographyV1;
  /** Declarations that were left out, each with the reason. */
  warnings: string[];
}

/** How a spec that serves the whole country writes it in `geography.states`. */
const WHOLE_COUNTRY = new Set(["us", "usa", "united states"]);

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const list = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  return value === undefined ? [] : [value];
};

/** The declared model, or why there is none. "Nationwide" is not read as "national". */
export function declaredServiceAreaModel(spec: DomainSpec): {
  model?: ServiceAreaModel;
  warning?: string;
} {
  const declared = text(spec.business_facts?.service_area_model);
  if (!declared) return {};
  const model = SERVICE_AREA_MODELS.find((known) => known === declared);
  return model
    ? { model }
    : {
        warning: `business_facts.service_area_model "${declared}" is not one of ${SERVICE_AREA_MODELS.join(", ")}; it is ignored`,
      };
}

function statesOf(spec: DomainSpec, warnings: string[]): { states: string[]; country: boolean } {
  const states = new Set<string>();
  let country = false;
  for (const declared of [spec.geography.primary_state, ...spec.geography.states]) {
    const code = usStateCode(declared);
    if (code) states.add(code);
    else if (WHOLE_COUNTRY.has(declared.trim().toLowerCase())) country = true;
    else warnings.push(`geography.states "${declared}" is not a US state; it is left out`);
  }
  return { states: [...states], country: country || states.size > 0 };
}

function serviceAreasOf(spec: DomainSpec, warnings: string[]): DeclaredServiceArea[] {
  const areas: DeclaredServiceArea[] = [];
  const seen = new Set<string>();
  for (const entry of list(spec.business_facts?.service_areas)) {
    const declared = text(entry);
    const city = parseDeclaredCity(declared);
    const area = city ? { name: city.city, state: city.state } : { name: declared };
    if (!area.name || /[{},\p{Cc}]/u.test(area.name) || area.name.length > 100) {
      warnings.push(`business_facts.service_areas "${declared}" is not a place name; left out`);
      continue;
    }
    const key = `${area.name.toLowerCase()}|${city?.state ?? ""}`;
    if (!seen.has(key)) areas.push(area);
    seen.add(key);
  }
  if (areas.length > CLIENT_GEOGRAPHY_LIMITS.service_areas)
    warnings.push(
      `business_facts.service_areas: only the first ${CLIENT_GEOGRAPHY_LIMITS.service_areas} are used`,
    );
  return areas.slice(0, CLIENT_GEOGRAPHY_LIMITS.service_areas);
}

/** Offices as declared. An entry that is not a real city and state is no office. */
function officesOf(spec: DomainSpec, warnings: string[]): DeclaredCity[] {
  const declared: unknown[] = list(spec.geography.physical_locations);
  const offices = declared.flatMap((entry): DeclaredCity[] => {
    const { city, state } = (entry ?? {}) as { city?: unknown; state?: unknown };
    const office = parseDeclaredCity(`${text(city)}, ${text(state)}`);
    if (office) return [office];
    warnings.push(
      `geography.physical_locations ${JSON.stringify(entry)} is not a US city and state; left out`,
    );
    return [];
  });
  return offices.slice(0, CLIENT_GEOGRAPHY_LIMITS.physical_locations);
}

/** The declared city, in either field a spec uses. A city without a state is not located. */
function primaryCityOf(spec: DomainSpec, state: string | undefined): DeclaredCity | undefined {
  const contractCity = text((spec.seo_contract as { city?: unknown } | undefined)?.city);
  return (
    parseDeclaredCity(contractCity) ??
    parseDeclaredCity(text(spec.business_facts?.locality)) ??
    // `seo_contract.city` has always been handed over beside the primary state.
    (contractCity && state ? parseDeclaredCity(`${contractCity}, ${state}`) : undefined)
  );
}

export function clientGeographyFromSpec(spec: DomainSpec): ClientGeographyReading {
  const warnings: string[] = [];
  const { model, warning } = declaredServiceAreaModel(spec);
  if (warning) warnings.push(warning);
  const { states, country } = statesOf(spec, warnings);
  const primaryState = usStateCode(spec.geography.primary_state);
  const primaryCity = primaryCityOf(spec, primaryState);
  const serviceAreas = serviceAreasOf(spec, warnings);
  const physicalLocations = officesOf(spec, warnings);
  const geography: ClientGeographyV1 = {
    schema: CLIENT_GEOGRAPHY_SCHEMA,
    ...(model ? { service_area_model: model } : {}),
    countries: country ? ["US"] : [],
    ...(primaryState ? { primary_state: primaryState } : {}),
    states_served: states,
    ...(primaryCity ? { primary_city: primaryCity } : {}),
    service_areas: serviceAreas,
    physical_locations: physicalLocations,
    source_refs: [
      "domain_spec:geography.primary_state",
      "domain_spec:geography.states",
      ...(model ? ["domain_spec:business_facts.service_area_model"] : []),
      ...(serviceAreas.length > 0 ? ["domain_spec:business_facts.service_areas"] : []),
      ...(physicalLocations.length > 0 ? ["domain_spec:geography.physical_locations"] : []),
    ],
  };
  assertClientGeographyV1(geography);
  return { geography, warnings };
}

/** Says each declaration that was left out once per caller. */
export function reportGeographyWarnings(clientId: string, warnings: readonly string[]): void {
  for (const warning of warnings)
    logger.warn({ clientId }, `Declared geography not used: ${warning}`);
}

/**
 * Where this client's search results are read, as the provider names the place.
 * Throws when the declared geography names no such place: research of somewhere
 * else would be bought and believed.
 */
export function searchLocationFromSpec(spec: DomainSpec): string {
  const { geography, warnings } = clientGeographyFromSpec(spec);
  reportGeographyWarnings(spec.client_id, warnings);
  const market = primaryMarket(geography);
  if (market.status === "resolved") return market.location_name;
  throw new Error(
    `SEARCH_MARKET_UNRESOLVED: ${market.reason} (geography.primary_state "${spec.geography.primary_state}")`,
  );
}
