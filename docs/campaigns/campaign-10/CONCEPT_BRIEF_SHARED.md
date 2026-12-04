# A2 disposable concept envelope (shared by all concept builders)

Authority: operator CTO_LAUNCH authorizes disposable local concept prototypes OUTSIDE product
repository worktrees, with no provider spend, no publication, no privileged execution.
- Write ONLY under /tmp/claude-0/s/252369128677/scratchpad/concepts/<your-id>/
- NEVER write into /home/user/Website-Bot, /home/user/SEO-Bot, /home/user/Cursor-Governance or /root/.cursor-governance.
- No npm/pip installs, no third-party runtime libraries, no CDN/external URLs, no web fonts from the internet.
  Hand-written HTML/CSS/vanilla JS (Canvas 2D / WebGL / SVG) only. Fonts: copy the OFL woff2 files from
  /tmp/claude-0/s/252369128677/scratchpad/baseline-site/fonts/ (licences alongside).
- No git commits, no pushes, no deploys, no model/API calls.

## Content authority (do not invent)
- Accepted content = the deployed replay baseline: /tmp/claude-0/s/252369128677/scratchpad/baseline-site/{index,crm-transformation/index,revops/index,how-it-works/index,contact/index}.html
  Reuse its headings, body copy, CTA label "Get AI Here", contact email/action, route set and nav labels.
  You may cut/reorder/shorten for composition, but every visible sentence must be traceable verbatim (or a strict
  subset) to that baseline. No new claims, metrics, customers, testimonials, deployments, scores, or "live demo" implication.
- Product authority: /home/user/Website-Bot/inputs/quantum_ai_partners/domain_spec.normalized.yaml (read-only):
  dark obsidian / violet palette, locked logo, five routes, static fallback, no interactive industry demo portal.
- Logo: /tmp/claude-0/s/252369128677/scratchpad/baseline-site/images/global-logo.jpg — copy bytes unchanged; you may
  position/scale it, never crop, recolor, redraw or filter it.
- Graph/CRM visuals use a fixed fictional seeded dataset clearly labeled "Conceptual illustration"; no fake product UI.

## Creative inputs
- Brief: /tmp/claude-0/s/252369128677/scratchpad/pack/Website-Intelligence-Realization-v1.0/QAP_CREATIVE_BRIEF.md
- Operator likes: prominent centered brand, gradients, floating/bottom navigation (see
  .../baseline/operator-floating-navigation-reference.png — translucent dock low in viewport; reinterpret, never copy),
  meaningful scroll-driven spatial graph (records -> nodes -> evidence edges -> highlighted path -> human-approved action).
- Operator rejects: generic Lovable/SaaS template look, top-left utility logo + top menu, uniform hero/card rhythm,
  ubiquitous rounded tiles, repeated CTA bands, empty imagery column, gradient as sole differentiator.
- Baseline to beat (what was rejected): /tmp/claude-0/s/252369128677/scratchpad/baseline-gallery/*.png
- Positive refs (principles only, never copy expression): Palantir (editorial focal points), Baseten (layered
  system diagrams), Modal (crisp annotated technical visuals), NVIDIA App (smooth disclosure), Linear (restraint/readability).
  Negative: Mintlify, Vercel marketing.

## Functional contract (every concept)
- All five routes exist as real pages with full HTML text; everything essential readable with JS disabled.
- Navigation reachable by keyboard; dock never obscures content (bottom padding); mobile 390px normal-flow fallback.
- prefers-reduced-motion: still sequence, no animated transitions.
- No scroll hijack, no focus trap, no autoplay audio, no offscreen animation loops (pause when not visible).
- Semantic headings (one h1/page), alt text, visible focus, AA contrast for body text.

## Required outputs in your directory
- site/  (static pages; open via `python3 -m http.server` from site/)
- shots/ desktop 1440x900 fold + full, mobile 390x844 fold + full for every route (Playwright, deviceScaleFactor 1),
  plus at least 4 scroll checkpoints of the signature section on desktop.
  Playwright: `require('playwright')` works from any dir; chromium.launch() needs no options. Write your capture
  script OUTSIDE site/ (e.g. tools/capture.js) and run it with node.
- js-off/ fold screenshot of home and signature route with javaScriptEnabled:false.
- CONCEPT.md: thesis (2-3 lines), composition system, brand placement, navigation model, signature interaction,
  how it differs from baseline AND from the other two territories, risks, content traceability table
  (visible heading -> baseline source file), and a checklist of the functional contract with PASS/FAIL/NOT RUN evidence.
- Return a short summary: paths, what passes, what does not, honest limits.
