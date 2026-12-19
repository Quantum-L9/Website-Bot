// L9_META: layer=campaign, role=presentation_mutation_catalog, status=active, version=1.0.0
/**
 * The bounded PRESENTATION-layer mutation catalog (Campaign 12). Each entry maps one
 * measured finding class to one change of an enumerated field of
 * website-bot.presentation-spec/v1 (schemas/presentation-spec.schema.json). Entries are
 * generic over any spec: they read and step existing enum values and never introduce
 * content, copy, a colour, a claim or a client literal. No LLM and no free-form edit takes
 * part: the same spec and finding always give the same candidate spec.
 *
 * A finding class with no entry here (a font that never ships, a decoration over copy, a
 * clipped mark) is not a presentation decision; its fix belongs to the TEMPLATE layer and
 * is reported, not attempted.
 */

import type { LayoutCheckId } from "../validation/rendered-layout/checks.js";
import type { QualityDimension } from "./types.js";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type SpecObject = { [key: string]: Json };

export interface MutationResult {
  spec: SpecObject;
  /** Dotted paths of every field the mutation changed, sorted. */
  changed: string[];
}

export interface PresentationMutation {
  id: string;
  check: LayoutCheckId;
  dimension: QualityDimension;
  description: string;
  /**
   * False for a hypothesis the catalog never proposes on its own: it exists so an operator
   * can name it, e.g. to witness that the loop rejects an inferior candidate.
   */
  auto: boolean;
  /** The candidate spec, or null when the mutation does not apply (already at its bound). */
  apply(spec: SpecObject): MutationResult | null;
}

const RHYTHM = ["tight", "normal", "chapter"] as const;
const GUTTER = ["compact", "normal", "generous"] as const;

const clone = (spec: SpecObject): SpecObject => structuredClone(spec);

const objectAt = (value: Json | undefined): SpecObject | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;

/** Steps one enum value by `delta` within `scale`; null when outside the scale or at a bound. */
function step(scale: readonly string[], value: Json | undefined, delta: number): string | null {
  if (typeof value !== "string") return null;
  const index = scale.indexOf(value);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= scale.length) return null;
  return scale[next] ?? null;
}

/** Steps visual_system.space.default_rhythm and every section's own rhythm by `delta`. */
function stepRhythm(spec: SpecObject, delta: number): MutationResult | null {
  const next = clone(spec);
  const changed: string[] = [];
  const space = objectAt(objectAt(next.visual_system)?.space);
  if (space) {
    const stepped = step(RHYTHM, space.default_rhythm, delta);
    if (stepped) {
      space.default_rhythm = stepped;
      changed.push("visual_system.space.default_rhythm");
    }
  }
  const routes = Array.isArray(next.routes) ? next.routes : [];
  routes.forEach((route, r) => {
    const sections = objectAt(route)?.sections;
    if (!Array.isArray(sections)) return;
    sections.forEach((section, s) => {
      const node = objectAt(section);
      if (!node || node.rhythm === undefined) return;
      const stepped = step(RHYTHM, node.rhythm, delta);
      if (stepped) {
        node.rhythm = stepped;
        changed.push(`routes[${r}].sections[${s}].rhythm`);
      }
    });
  });
  return changed.length > 0 ? { spec: next, changed: changed.sort() } : null;
}

export const PRESENTATION_MUTATIONS: readonly PresentationMutation[] = [
  {
    id: "rhythm-step-down",
    check: "vertical-gap-excess",
    dimension: "visual.spacing",
    description:
      "Step the default section rhythm and every section rhythm one level tighter (chapter -> normal -> tight)",
    auto: true,
    apply: (spec) => stepRhythm(spec, -1),
  },
  {
    id: "gutter-step-down",
    check: "vertical-gap-excess",
    dimension: "visual.spacing",
    description: "Step the spacing gutter one level tighter (generous -> normal -> compact)",
    auto: true,
    apply: (spec) => {
      const next = clone(spec);
      const space = objectAt(objectAt(next.visual_system)?.space);
      const stepped = space ? step(GUTTER, space.gutter, -1) : null;
      if (space === null || stepped === null) return null;
      space.gutter = stepped;
      return { spec: next, changed: ["visual_system.space.gutter"] };
    },
  },
  {
    id: "narrow-hide-current-route",
    check: "label-truncated",
    dimension: "responsive.navigation",
    description:
      "Show only the menu label in the narrow navigation summary, not the current route beside it",
    auto: true,
    apply: (spec) => {
      const next = clone(spec);
      const narrow = objectAt(objectAt(next.navigation)?.narrow);
      if (narrow?.show_current_route !== true) return null;
      narrow.show_current_route = false;
      return { spec: next, changed: ["navigation.narrow.show_current_route"] };
    },
  },
  {
    id: "rhythm-step-up",
    check: "vertical-gap-excess",
    dimension: "visual.spacing",
    description:
      "Step every section rhythm one level looser (tight -> normal -> chapter): a deliberately inferior hypothesis for the rejection witness",
    auto: false,
    apply: (spec) => stepRhythm(spec, 1),
  },
];

/** The mutations the catalog proposes for a finding class, in order of preference. */
export function mutationsFor(check: string): PresentationMutation[] {
  return PRESENTATION_MUTATIONS.filter((mutation) => mutation.auto && mutation.check === check);
}

export function mutationById(id: string): PresentationMutation {
  const mutation = PRESENTATION_MUTATIONS.find((entry) => entry.id === id);
  if (!mutation)
    throw new Error(
      `unknown presentation mutation ${id}; known: ${PRESENTATION_MUTATIONS.map((entry) => entry.id).join(", ")}`,
    );
  return mutation;
}
