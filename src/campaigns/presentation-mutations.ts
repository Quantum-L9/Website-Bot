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

import type { MotionCheckId } from "../validation/motion-probe.js";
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
  check: LayoutCheckId | MotionCheckId;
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
const INTENSITY = ["low", "medium", "high"] as const;
const PARALLAX = "website-bot.capability/layered-parallax@1";
const REVEAL = "website-bot.capability/scroll-reveal@1";

/** Every section that carries a scene, with its dotted path. */
function sceneSections(
  spec: SpecObject,
): Array<{ node: SpecObject; scene: SpecObject; path: string }> {
  const routes = Array.isArray(spec.routes) ? spec.routes : [];
  return routes.flatMap((route, r) => {
    const sections = objectAt(route)?.sections;
    if (!Array.isArray(sections)) return [];
    return sections.flatMap((section, s) => {
      const node = objectAt(section);
      const scene = objectAt(node?.scene);
      return node && scene ? [{ node, scene, path: `routes[${r}].sections[${s}]` }] : [];
    });
  });
}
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

/** Steps every scene's motion intensity one level lower (high -> medium -> low). */
function stepDownSceneIntensity(spec: SpecObject): MutationResult | null {
  const next = clone(spec);
  const changed: string[] = [];
  for (const { scene, path } of sceneSections(next)) {
    const motion = objectAt(scene.motion);
    const stepped = motion ? step(INTENSITY, motion.intensity, -1) : null;
    if (motion && stepped) {
      motion.intensity = stepped;
      changed.push(`${path}.scene.motion.intensity`);
    }
  }
  return changed.length > 0 ? { spec: next, changed: changed.sort() } : null;
}

/** Removes every scene: each section renders its static composition. */
function removeScenes(spec: SpecObject): MutationResult | null {
  const next = clone(spec);
  const found = sceneSections(next);
  for (const { node } of found) delete node.scene;
  return found.length > 0
    ? { spec: next, changed: found.map(({ path }) => `${path}.scene`) }
    : null;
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
  /* Campaign 14: motion. Each repairs a motion-probe finding by changing the scene's closed
   * tokens, never its implementation; the static fallback is always the last step. */
  {
    id: "scene-intensity-step-down",
    check: "motion-covers-cta",
    dimension: "conversion.primary_cta",
    description:
      "Step every scene's motion intensity one level lower (high -> medium -> low), so moving planes travel less",
    auto: true,
    apply: stepDownSceneIntensity,
  },
  {
    id: "parallax-to-reveal",
    check: "motion-static-plane",
    dimension: "visual.coherence",
    description:
      "Replace each layered parallax with a scroll reveal of the section's content: the same section, no decorative planes",
    auto: true,
    apply: (spec) => {
      const next = clone(spec);
      const changed: string[] = [];
      for (const { node, scene, path } of sceneSections(next)) {
        if (scene.capability !== PARALLAX) continue;
        const intensity = objectAt(scene.motion)?.intensity ?? "low";
        node.scene = {
          capability: REVEAL,
          motion: { kind: "reveal", intensity },
          fallback: "static",
        };
        changed.push(`${path}.scene`);
      }
      return changed.length > 0 ? { spec: next, changed } : null;
    },
  },
  {
    id: "scene-to-static",
    check: "motion-incomplete",
    dimension: "visual.legibility",
    description:
      "Remove every scene: each section renders its static composition, which is always complete",
    auto: true,
    apply: removeScenes,
  },
  {
    id: "long-frames-intensity-step-down",
    check: "motion-long-frames",
    dimension: "visual.coherence",
    description:
      "Step every scene's motion intensity one level lower when scrolling its scenes blocks frames: less travel, fewer layers repainted",
    auto: true,
    apply: stepDownSceneIntensity,
  },
  {
    id: "fallback-scene-to-static",
    check: "motion-fallback-differs",
    dimension: "visual.coherence",
    description:
      "Remove every scene when the page without scroll-timeline support differs from its reduced-motion render: the static composition is the same for every engine",
    auto: true,
    apply: removeScenes,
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
