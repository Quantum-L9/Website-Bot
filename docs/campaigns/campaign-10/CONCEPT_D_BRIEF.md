# Concept D build brief (overnight, offline)

Authority: operator supplied "QAP Concept D Overnight Visual Pack" (offline only; no spend, deploy, merge,
repo mutation, production/DNS). Everything in /tmp/claude-0/s/252369128677/scratchpad/CONCEPT_BRIEF_SHARED.md still
applies (write scope, no installs/CDNs/external URLs, content authority = baseline copy verbatim, logo bytes unchanged,
functional contract). Write ONLY under /tmp/claude-0/s/252369128677/scratchpad/concepts/D/.

Read first, in order:
1. /tmp/claude-0/s/252369128677/scratchpad/packD/QAP-Concept-D/START_HERE.md (the operator's brief — binding).
2. /tmp/claude-0/s/252369128677/scratchpad/packD/storyboard.png (rendered direction/graph-scroll-storyboard.svg):
   shaded violet sphere nodes, dotted spatial plane, four checkpoints, evidence/approval chips. A target, not a mockup.
3. Existing concepts: concepts/A (brand + dock), concepts/B (editorial plates, annotation), concepts/C (chapters,
   skip path), concepts/slice (tested graph engine: scene.js, prove.js, build-svg.js). Look at their shots/ PNGs,
   CONCEPT.md "weaknesses", and the comparison /tmp/claude-0/s/252369128677/scratchpad/packet/A2-contact-sheet.png.
4. Reference dossier /tmp/claude-0/s/252369128677/scratchpad/a1/DOSSIER.md and a1/shots (Palantir, Baseten, Modal,
   NVIDIA App, Linear positive/mixed; Mintlify, Vercel negative). Principles only, never copy expression.
5. Rejected baseline: /tmp/claude-0/s/252369128677/scratchpad/baseline-gallery/*.png and baseline-site/ (copy source).

Known weaknesses to fix, not inherit:
- A: canvas label collisions; logo used as graph hub (operator now forbids logo as graph centre); "See How It Works" new label.
- B: left rail instead of low dock; headline overlapping ring labels; unreadable decorative micro-text.
- C: first viewport lacked the proposition and Get AI Here in body; ledger shown twice; ~4 screens of sticky scroll.
- Slice: one mobile step partly under the sticky stage.

Non-negotiables for D:
- Opening: locked logo prominent and purposeful, sculpted obsidian/violet gradient field, the buyer proposition
  (baseline home h1 + lede) and "Get AI Here" visible in the first viewport at 1440x900 AND 390x844. No intro gate.
- Low translucent floating dock (QAP-specific): active state, scroll cue, keyboard + touch, safe-area
  (env(safe-area-inset-bottom)), never covers content; mobile bottom bar with a no-JS disclosure for routes.
- Signature graph: larger and readable; rows lift into graph, camera perspective changes, evidence-backed path
  illuminates, proposed human-reviewed action appears. Logo is NOT the graph centre. Labels collision-free (implement
  real label collision avoidance and assert zero overlapping label boxes at every checkpoint, desktop and 390px).
  Pure function of scroll; reversible; no hijack; zero idle/offscreen rendering; static SVG fallback generated from the
  same model; reduced-motion stills; mobile simplification; skip link. Build on slice/scene.js rather than starting over.
- Five routes with distinct visual identities inside one brand system: / (proposition + signature preview),
  /crm-transformation (relationships: the main spatial transformation), /revops (prioritisation + approval, no fake
  scores), /how-it-works (four steps with an actual graph, not a repeat of home), /contact (truthful, email-first,
  easy). Use scale, depth, negative space, purposeful chapter transitions. No card grids, no repeated CTA bands.
- Copy: every visible sentence verbatim (or strict subset) from baseline-site. Keep a machine-checked traceability
  table; list every non-baseline interface label separately for operator sign-off and keep that list SHORT.
- Fictional data clearly labelled; no guaranteed deals; "Conceptual illustration".

Required outputs under concepts/D/:
- site/ (five routes), tools/ (build + capture + prove scripts, run with node from tools/, serving site/ on 127.0.0.1).
- shots/: every route desktop 1440x900 fold+full, 1920x1080 fold, mobile 390x844 fold+full, 320x640 fold;
  >=6 signature checkpoints desktop + 4 mobile for home and /crm-transformation; reduced-motion stills.
- js-off/: fold + signature section for every route.
- proof/: results.json with: scene state per checkpoint, reversibility (state + canvas hash equality on reverse),
  label-overlap count per checkpoint, dock-occlusion check (last content bottom vs dock top) per route/viewport,
  console errors, horizontal overflow, h1 count, idle render count, offscreen render count, rAF frame timing over a
  scripted scroll, JS/CSS/font bytes, LCP and CLS via PerformanceObserver (headless lab, label it so), a recordVideo
  webm of the full home scroll and of /crm-transformation, and network requests (must be same-origin only).
- CONCEPT.md: thesis; how it fuses A/B/C (and what was deliberately NOT carried over); per-route identity; dock spec;
  graph spec; reference principle -> D expression table (cite dossier refs); candid self-critique; known limits;
  untested (real devices, screen readers).
Iterate visually at least three rounds: capture, Read the PNGs, fix what looks generic, weak or cluttered. The bar is a
site a first-rate design agency would proudly publish. Return a concise summary with paths and evidence.
