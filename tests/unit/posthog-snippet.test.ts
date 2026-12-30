// L9_META: layer=source, role=tracked_file, status=active, version=1.1.0

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  POSTHOG_EVENTS,
  POSTHOG_LEGACY_EVENT_ALIASES,
  POSTHOG_SITE_EMITTED_EVENTS,
} from "@quantum-l9/bot-interop";
import { externalReferenceFindings } from "../../src/build-sandbox/postvalidate.js";
import {
  analyticsClientScript,
  WEB_VITALS_EVENT,
  webVitalsScript,
} from "../../src/stages/analytics-client.js";
import { PostHogSnippetStage } from "../../src/stages/PostHogSnippetStage.js";
import { validateGeneratedSite } from "../../src/validation/validate-generated-site.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext, withEnv } from "../helpers/siteFactoryFixture.js";

async function injectedLayout(): Promise<{
  ctx: ReturnType<typeof fixtureContext>;
  layout: string;
  cleanup: () => void;
}> {
  const ctx = fixtureContext();
  try {
    await realizeCompilerPathFixture(ctx);
    await withEnv(
      {
        PUBLIC_POSTHOG_KEY: "fixture-public-project-key",
        POSTHOG_HOST: "https://us.i.posthog.com",
      },
      async () => {
        const stage = new PostHogSnippetStage();
        await stage.run(ctx);
        await stage.run(ctx);
      },
    );
    // The bootstrap is a shell-owned static file under the CSP (ADR-0023 §1,
    // OD-4); the layout carries only its <script src> tag. The assertions below
    // read both together, as the browser does.
    const layoutSource = readFileSync(join(ctx.outputDir, "src/layouts/BaseLayout.astro"), "utf-8");
    const bootstrap = readFileSync(join(ctx.outputDir, "public/l9-shell/analytics.js"), "utf-8");
    return { ctx, layout: `${layoutSource}\n${bootstrap}`, cleanup: () => cleanupContext(ctx) };
  } catch (error) {
    cleanupContext(ctx);
    throw error;
  }
}

/** Every event name the generated snippet captures, as PostHog will receive it. */
function capturedEventNames(layout: string): string[] {
  return [...layout.matchAll(/[^.\w]capture\("([^"]+)"/g)].map((m) => m[1] as string);
}

void test("injects one syntactically closed PostHog script and remains idempotent", async () => {
  const { ctx, layout, cleanup } = await injectedLayout();
  try {
    assert.equal(layout.match(/L9:POSTHOG:INJECTED/g)?.length, 1);
    assert.equal(layout.match(/<script src="\/l9-shell\/analytics\.js"/g)?.length, 1);
    assert.match(layout, /data-posthog-host="https:\/\/us\.i\.posthog\.com"/);
    assert.match(layout, /<\/script>/);
    assert.doesNotMatch(layout, /<\\\/script>/);
    assert.doesNotMatch(layout, /is:inline define:vars/, "no inline bootstrap under the CSP");
    assert.ok(existsSync(join(ctx.outputDir, "public/l9-shell/vitals.js")));
    validateGeneratedSite(ctx.outputDir, ctx.domainSpec.routes);
  } finally {
    cleanup();
  }
});

void test("the analytics files name no external address, which post-build validation refuses", () => {
  for (const script of [analyticsClientScript(), webVitalsScript()]) {
    assert.deepEqual(externalReferenceFindings("l9-shell/file.js", script, new Set()), []);
    assert.doesNotMatch(script, /\/\//);
  }
});

void test("both analytics files carry the mark Core requires of generated site code", () => {
  for (const script of [analyticsClientScript(), webVitalsScript()])
    assert.match(script, /^\/\* L9_META: layer=generated_site, /);
});

void test("both analytics files together stay under 10 KB on the wire", () => {
  const wire = [analyticsClientScript(), webVitalsScript()].map((text) => gzipSync(text).length);
  assert.ok(
    wire[0] !== undefined && wire[1] !== undefined && wire[0] + wire[1] < 10_240,
    `${wire}`,
  );
});

void test("emits exactly the shared event vocabulary and the vitals event: no orphan literals", async () => {
  const { layout, cleanup } = await injectedLayout();
  try {
    const emitted = capturedEventNames(layout);
    const expected = new Set<string>([
      POSTHOG_EVENTS.PAGEVIEW,
      ...POSTHOG_SITE_EMITTED_EVENTS,
      ...Object.values(POSTHOG_LEGACY_EVENT_ALIASES),
      "web_vitals",
    ]);
    // SEO-Bot's query names this event too: renaming it here silently ends the data.
    assert.equal(WEB_VITALS_EVENT, "web_vitals");
    assert.deepEqual(new Set(emitted), expected);
    // Each site-emitted event is captured once per interaction (plus its alias).
    for (const event of POSTHOG_SITE_EMITTED_EVENTS) {
      assert.equal(emitted.filter((name) => name === event).length, 1, event);
    }
    // No single-quoted literal event names survive: the contract is the only source.
    assert.doesNotMatch(layout, /capture\('/);
  } finally {
    cleanup();
  }
});

void test("captures scroll depth as an integer percent with the contract property shape", async () => {
  const { layout, cleanup } = await injectedLayout();
  try {
    assert.match(layout, /scroll_depth: Math\.round\(depth \* 100\), page_path: pagePath/);
    assert.match(layout, new RegExp(`capture\\("${POSTHOG_EVENTS.SCROLL_DEPTH}", props\\)`));
    assert.match(layout, /visibilitychange/);
    assert.match(layout, /label: \(el\.textContent \|\| ''\)\.trim\(\), page_path: pagePath/);
    assert.match(layout, /form_id: form\.id \|\| 'unknown', page_path: pagePath/);
  } finally {
    cleanup();
  }
});

void test("legacy alias events keep their pre-contract property shape during the transition", async () => {
  const { layout, cleanup } = await injectedLayout();
  try {
    const ctaAlias = POSTHOG_LEGACY_EVENT_ALIASES[POSTHOG_EVENTS.CTA_CLICKED];
    const formAlias = POSTHOG_LEGACY_EVENT_ALIASES[POSTHOG_EVENTS.LEAD_FORM_SUBMITTED];
    assert.ok(ctaAlias && formAlias, "transition window is open for both legacy names");
    assert.match(layout, /var legacyProps = \{ label: props\.label, page: pagePath \};/);
    assert.match(layout, /var legacyProps = \{ formId: props\.form_id, page: pagePath \};/);
    assert.match(layout, new RegExp(`capture\\("${ctaAlias}", legacyProps\\)`));
    assert.match(layout, new RegExp(`capture\\("${formAlias}", legacyProps\\)`));
    // Canonical events never receive the legacy shape.
    assert.match(layout, new RegExp(`capture\\("${POSTHOG_EVENTS.CTA_CLICKED}", props\\)`));
    assert.match(layout, new RegExp(`capture\\("${POSTHOG_EVENTS.LEAD_FORM_SUBMITTED}", props\\)`));
  } finally {
    cleanup();
  }
});

void test("does not expose an ambiguous legacy PostHog credential", async () => {
  const ctx = fixtureContext();
  try {
    await realizeCompilerPathFixture(ctx);
    await withEnv(
      {
        PUBLIC_POSTHOG_KEY: undefined,
        POSTHOG_KEY: "personal-looking-token",
        POSTHOG_REQUIRED: "true",
      },
      async () => {
        await assert.rejects(() => new PostHogSnippetStage().run(ctx), /no public project key/);
      },
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("an end-to-end run that targets production refuses to ship without analytics", async () => {
  const ctx = fixtureContext();
  try {
    ctx.mode = "end-to-end";
    const absent = {
      PUBLIC_POSTHOG_KEY: undefined,
      POSTHOG_KEY: undefined,
      POSTHOG_REQUIRED: undefined,
    };
    await withEnv({ ...absent, VERCEL_TARGET: "production" }, () =>
      assert.rejects(() => new PostHogSnippetStage().run(ctx), /PUBLIC_POSTHOG_KEY/),
    );
    await withEnv({ ...absent, VERCEL_TARGET: "preview" }, () =>
      new PostHogSnippetStage().run(ctx),
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("a replacement pattern in the configuration is inserted as text, not expanded", async () => {
  const ctx = fixtureContext();
  try {
    const layout = join(ctx.outputDir, "src/layouts/BaseLayout.astro");
    mkdirSync(join(ctx.outputDir, "src/layouts"), { recursive: true });
    writeFileSync(layout, "<html><head></head><body></body></html>\n");
    await withEnv(
      {
        PUBLIC_POSTHOG_KEY: "fixture-public-project-key",
        POSTHOG_HOST: "https://a$&b$'c.example.com",
      },
      () => new PostHogSnippetStage().run(ctx),
    );
    const injected = readFileSync(layout, "utf-8");
    assert.match(injected, /data-posthog-host="https:\/\/a\$&amp;b\$'c\.example\.com"/);
    assert.equal(injected.match(/<\/head>/g)?.length, 1);
  } finally {
    cleanupContext(ctx);
  }
});
