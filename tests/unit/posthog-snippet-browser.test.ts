// L9_META: layer=test, role=posthog_snippet_browser, status=active, version=2.0.0
//
// The two analytics files the stage writes, in a real browser, under the response headers the shell
// ships. A local server stands in for PostHog (its address replaces PostHog's in the tag and in the
// policy) and accepts what PostHog's capture service reads (rust/capture/src/v0_request.rs,
// BatchedRequest): nothing leaves the machine. It is a server and not a Playwright route because a
// route does not see the beacon of a page that is being left.
//
// Chromium is Playwright's own where it is installed (CI installs it), else the image's copy. With
// neither, the launch fails and so does the test: it is never skipped.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { POSTHOG_EVENTS } from "@quantum-l9/bot-interop";
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright";
import { shellPolicy, vercelHeaderRules } from "../../src/build-sandbox/shell-policy.js";
import {
  WEB_VITAL_METRICS,
  WEB_VITALS_EVENT,
  WEB_VITALS_PATH,
} from "../../src/stages/analytics-client.js";
import {
  POSTHOG_BOOTSTRAP_PATH,
  PostHogSnippetStage,
} from "../../src/stages/PostHogSnippetStage.js";
import { cleanupContext, fixtureContext, withEnv } from "../helpers/siteFactoryFixture.js";

const KEY = "fixture-public-project-key";
const HOST = "https://us.i.posthog.com";
const STORE = `ph_${KEY}_posthog`;
const IMAGE_CHROMIUM = "/opt/pw-browsers/chromium";
const DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36";
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function launch(): Promise<Browser> {
  const own = existsSync(chromium.executablePath()) || !existsSync(IMAGE_CHROMIUM);
  return chromium.launch(own ? {} : { executablePath: IMAGE_CHROMIUM });
}

interface Sent {
  event: string;
  uuid: string;
  distinct_id: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

interface Session {
  page: Page;
  origin: string;
  sent: Sent[];
  external: string[];
  named: (event: string) => Sent[];
  leave: () => Promise<void>;
  violations: () => Promise<string[]>;
}

interface SessionOptions {
  path?: string;
  referrer?: string;
  context?: BrowserContextOptions;
  /** Run in the page before any of its scripts. */
  init?: string;
  /** Leave the browser recognisable as automated, as a crawler is. */
  automated?: boolean;
  /** How many requests PostHog answers with 503 first. */
  failures?: number;
  /** Serve vitals.js as a file the browser cannot parse. */
  brokenVitals?: boolean;
}

/** The tag and the files PostHogSnippetStage really writes. */
async function emitted(): Promise<{ tag: string; bootstrap: string; vitals: string }> {
  const ctx = fixtureContext();
  try {
    const layout = join(ctx.outputDir, "src/layouts/BaseLayout.astro");
    mkdirSync(join(ctx.outputDir, "src/layouts"), { recursive: true });
    writeFileSync(layout, "<html><head></head><body><slot /></body></html>\n");
    await withEnv({ PUBLIC_POSTHOG_KEY: KEY, POSTHOG_KEY: undefined, POSTHOG_HOST: HOST }, () =>
      new PostHogSnippetStage().run(ctx),
    );
    const tag = /<script src="[^"]+" defer[^>]*><\/script>/.exec(readFileSync(layout, "utf-8"));
    assert.ok(tag, "the stage inserts its script tag");
    const read = (path: string) => readFileSync(join(ctx.outputDir, "public", path), "utf-8");
    return { tag: tag[0], bootstrap: read(POSTHOG_BOOTSTRAP_PATH), vitals: read(WEB_VITALS_PATH) };
  } finally {
    cleanupContext(ctx);
  }
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** What PostHog's capture service requires of a batch; a preflight (OPTIONS) is refused with it. */
function readBatch(method: string, url: string, text: string): Sent[] {
  assert.equal(`${method} ${url}`, "POST /batch/");
  const payload = JSON.parse(text) as { api_key: string; sent_at: string; batch: Sent[] };
  assert.equal(payload.api_key, KEY);
  assert.ok(!Number.isNaN(Date.parse(payload.sent_at)));
  for (const event of payload.batch) {
    assert.match(event.uuid, UUID_V7);
    assert.ok(event.distinct_id && event.event && !Number.isNaN(Date.parse(event.timestamp)));
  }
  return payload.batch;
}

async function withSession(options: SessionOptions, body: (session: Session) => Promise<void>) {
  const { tag, bootstrap, vitals } = await emitted();
  const sent: Sent[] = [];
  const refused: string[] = [];
  let failures = options.failures ?? 0;
  const posthog = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      const unavailable = failures-- > 0;
      response.writeHead(unavailable ? 503 : 200, { "access-control-allow-origin": "*" });
      response.end('{"status":"Ok"}');
      if (unavailable) return;
      try {
        sent.push(...readBatch(request.method ?? "", request.url ?? "", text));
      } catch (error) {
        refused.push(String(error));
      }
    });
  });
  const posthogOrigin = await listen(posthog);
  const local = (text: string) => text.replaceAll(HOST, posthogOrigin);
  const headers = Object.fromEntries(
    (vercelHeaderRules(shellPolicy({ analyticsOrigin: HOST }))[0]?.headers ?? []).map((header) => [
      header.key,
      local(header.value),
    ]),
  );
  assert.match(headers["Content-Security-Policy"] ?? "", /script-src 'self' [^;]*;/);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Probe</title>${local(tag)}<script src="/slow.js" defer></script></head><body>
<h1 id="headline">A headline large enough to be the largest paint</h1>
<button type="button" id="work" data-cta>Book a visit</button>
<a href="mailto:office@example.com">Email the office</a> <a href="#about">About</a>
<nav><a data-cta href="/prices/?ref=a@example.net#top">Prices</a></nav>
<section><div data-section="offer"><p>Copy</p></div><a data-cta href="https://booking.example.org/u/a@example.net">Book online</a>
<div id="quote"><form action="/received" method="post" data-unnamed><input name="id"><button type="submit" data-cta>Ask</button> <a href="tel:+15550100">Call</a></form></div></section>
<form id="lead" action="/received" method="post"><input name="email"><textarea name="message"></textarea><button type="submit">Send</button></form></body></html>`;
  // A handler slow enough to be a measurable interaction.
  const slow = `document.getElementById("work").addEventListener("click", () => { const end = performance.now() + 120; while (performance.now() < end); });`;
  // The page that is measured has its text area last, on a line of its own. Chromium may lay it out
  // again at another size while the page is being left, and that moves what stands beside or after it.
  const area = '<textarea name="message"></textarea>';
  const still = html.replace(area, "").replace("</form></body>", `<p>${area}</p></form></body>`);
  const files: Record<string, [string, string]> = {
    "/": ["text/html", html],
    "/services/": ["text/html", still],
    "/received": ["text/html", "<!doctype html><title>Received</title>"],
    "/slow.js": ["text/javascript", slow],
    [POSTHOG_BOOTSTRAP_PATH]: ["text/javascript", bootstrap],
    [WEB_VITALS_PATH]: ["text/javascript", options.brokenVitals ? "class { ?" : vitals],
  };
  const server = createServer((request, response) => {
    const file = files[new URL(request.url ?? "/", "http://localhost").pathname];
    response.writeHead(file ? 200 : 404, { ...headers, "content-type": file?.[0] ?? "text/plain" });
    response.end(file?.[1] ?? "");
  });
  const origin = await listen(server);
  const browser = await launch();
  try {
    const context = await browser.newContext({ userAgent: DESKTOP, ...options.context });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const external: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (/^https?:/.test(url) && !url.startsWith(`${origin}/`))
        external.push(url.replace(posthogOrigin, HOST));
    });
    if (!options.automated)
      await page.addInitScript(
        "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });",
      );
    if (options.init) await page.addInitScript(options.init);
    await page.addInitScript(`window.__violations = [];
      document.addEventListener("securitypolicyviolation", (event) =>
        window.__violations.push(event.violatedDirective + " " + event.blockedURI));`);
    await page.goto(`${origin}${options.path ?? "/"}`, {
      waitUntil: "load",
      ...(options.referrer ? { referer: options.referrer } : {}),
    });
    await body({
      page,
      origin,
      sent,
      external,
      named: (event) => sent.filter((entry) => entry.event === event),
      leave: async () => {
        await page.goto(`${origin}/received`);
      },
      violations: () => page.evaluate<string[]>("window.__violations"),
    });
    assert.deepEqual(refused, [], "PostHog could read every request");
  } finally {
    await browser.close();
    for (const running of [server, posthog]) {
      running.close();
      running.closeAllConnections();
    }
  }
}

async function eventually(what: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!holds()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const own = (event: Sent | undefined, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, event?.properties[name]]));

void test("pageview, calls to action and leads reach PostHog's batch endpoint under the shipped CSP, with one visitor and one session", {
  timeout: 120_000,
}, async () => {
  await withSession({}, async ({ page, origin, sent, external, named, violations }) => {
    await eventually("the pageview", () => named(POSTHOG_EVENTS.PAGEVIEW).length > 0);
    const [pageview] = named(POSTHOG_EVENTS.PAGEVIEW);
    const { $session_id, $device_id, ...known } = pageview?.properties ?? {};
    assert.match(String($session_id), UUID_V7);
    assert.equal($device_id, pageview?.distinct_id);
    assert.deepEqual(known, {
      title: "Probe",
      $current_url: `${origin}/`,
      $host: new URL(origin).host,
      $pathname: "/",
      $referrer: "$direct",
      $referring_domain: "$direct",
      $browser: "Chrome",
      $os: "Windows",
      $device_type: "Desktop",
      $screen_width: 1280,
      $screen_height: 720,
      $viewport_width: 1280,
      $viewport_height: 720,
      $lib: "l9-shell",
      $lib_version: "1.0.0",
      $process_person_profile: false,
    });

    await page.click("button[data-cta]");
    await page.click('a[href="#about"]');
    await page.click('a[href^="mailto:"]');
    const labels = () => named(POSTHOG_EVENTS.CTA_CLICKED).map((entry) => entry.properties.label);
    await eventually("the email click", () => labels().includes("Email the office"));
    assert.deepEqual(labels(), ["Book a visit", "Email the office"], "a plain link is not tracked");
    assert.deepEqual(await violations(), []);

    // The form navigates away at once, so its event leaves with the page.
    await page.fill("input[name=email]", "visitor@example.net");
    await page.fill("textarea[name=message]", "a private message");
    await page.click("form#lead button");
    await eventually("the lead event", () => named(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED).length > 0);
    const [lead] = named(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED);
    assert.deepEqual(own(lead, ["form_id", "page_path"]), { form_id: "lead", page_path: "/" });
    await eventually("scroll depth", () => named(POSTHOG_EVENTS.SCROLL_DEPTH).length > 0);
    assert.equal(new Set(sent.map((entry) => entry.distinct_id)).size, 1);
    assert.deepEqual(
      [...new Set(sent.map((entry) => entry.properties.$session_id))],
      [$session_id],
    );
    assert.equal(new Set(sent.map((entry) => entry.uuid)).size, sent.length);
    assert.doesNotMatch(JSON.stringify(sent), /visitor@example\.net|a private message/);
    assert.deepEqual([...new Set(external)], [`${HOST}/batch/`], "no other address is asked");
  });
});

void test("a call to action says where it leads and stands, never whom it reaches; a form without an id is named by its block", {
  timeout: 120_000,
}, async () => {
  await withSession({}, async ({ page, sent, named }) => {
    // The clicks are recorded and the page stays: a link is followed after its handlers ran.
    await page.evaluate(
      `document.addEventListener("click", (event) => { if (event.target.closest("a")) event.preventDefault(); });`,
    );
    for (const selector of ["#work", "nav a", "section > a", '[href^="tel:"]', '[href^="mailto:"]'])
      await page.click(selector);
    await page.click("[data-unnamed] button");
    await eventually("the form", () => named(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED).length > 0);
    assert.deepEqual(
      named(POSTHOG_EVENTS.CTA_CLICKED).map((entry) =>
        own(entry, ["label", "page_path", "destination", "region"]),
      ),
      [
        ["Book a visit", undefined, undefined],
        ["Prices", "/prices/", "nav"],
        ["Book online", "external", "offer"],
        ["Call", "tel", "offer"],
        ["Email the office", "mailto", undefined],
        ["Ask", undefined, "offer"],
      ].map(([label, destination, region]) => ({ label, page_path: "/", destination, region })),
    );
    const [form] = named(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED);
    assert.equal(form?.properties.form_id, "quote", "a field named id is not the form's id");
    assert.doesNotMatch(JSON.stringify(sent), /example\.(net|org|com)|15550100|ref=/);
    for (const [alias, keys] of [
      ["cta_click", ["label", "page"]],
      ["form_submit", ["formId", "page"]],
    ] as const) {
      assert.ok(named(alias).length > 0);
      for (const entry of named(alias))
        assert.deepEqual(
          Object.keys(entry.properties).filter((key) => /^[a-z]/.test(key)),
          keys,
          `${alias} keeps the shape it always had`,
        );
    }
  });
});

void test("a visit reports its Core Web Vitals once each when the page is left, with the device and the page", {
  timeout: 120_000,
}, async () => {
  await withSession(
    { path: "/services/?email=visitor@example.net", context: { userAgent: PHONE } },
    async ({ page, named, leave }) => {
      await page.click("#work");
      // The library reads an interaction when the browser is idle, within a second (whenIdleOrHidden).
      await page.waitForTimeout(1500);
      await leave();
      const last = () =>
        new Map(
          named(WEB_VITALS_EVENT).map((entry) => [String(entry.properties.metric_name), entry]),
        );
      await eventually("LCP, INP and CLS", () => ["LCP", "INP", "CLS"].every((m) => last().has(m)));
      const [pageview] = named(POSTHOG_EVENTS.PAGEVIEW);
      for (const [metric, entry] of last()) {
        const name = metric.toLowerCase();
        assert.ok((WEB_VITAL_METRICS as readonly string[]).includes(name), metric);
        const value = entry.properties[name];
        assert.ok(typeof value === "number" && value >= 0, `${metric} ${value}`);
        assert.equal(entry.properties.unit, metric === "CLS" ? "score" : "ms");
        assert.match(String(entry.properties.metric_id), /^v\d+-/);
        assert.deepEqual(
          own(entry, ["rating", "navigation_type", "page_path", "$pathname", "$device_type"]),
          {
            rating: "good",
            navigation_type: "navigate",
            page_path: "/services/",
            $pathname: "/services/",
            $device_type: "Mobile",
          },
          metric,
        );
        assert.equal(entry.properties.$session_id, pageview?.properties.$session_id);
        assert.equal(entry.distinct_id, pageview?.distinct_id);
      }
      assert.equal(last().get("CLS")?.properties.cls, 0, "a page that never shifted reports zero");
      assert.ok(Number(last().get("INP")?.properties.inp) >= 100);
      assert.equal(last().get("INP")?.properties.slowest_part, "processing_duration");
      assert.equal(last().get("INP")?.properties.element, "#work");
      assert.equal(last().get("LCP")?.properties.element, "#headline");
      assert.doesNotMatch(JSON.stringify(named(WEB_VITALS_EVENT)), /visitor/);
    },
  );
});

void test("leads are still tracked in a browser that cannot parse the measurement library", {
  timeout: 120_000,
}, async () => {
  await withSession({ brokenVitals: true }, async ({ page, named }) => {
    await page.click("form#lead button");
    await eventually("the lead", () => named(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED).length > 0);
    assert.equal(named(POSTHOG_EVENTS.PAGEVIEW).length, 1);
    assert.equal(named(WEB_VITALS_EVENT).length, 0);
  });
});

void test("no query string or fragment leaves the page, the utm parameters excepted", {
  timeout: 120_000,
}, async () => {
  await withSession(
    {
      path: "/?email=visitor@example.net&utm_source=mail&next=/a?b=private&utm_campaign=may+sale&utm_term=visitor%40example.net&utm_email=visitor&gclid=private#private",
      init: `Object.defineProperty(Document.prototype, "referrer", { get: () => "https://www.google.com/search?q=jane+roe&utm_source=news" });`,
    },
    async ({ sent, origin }) => {
      await eventually("the pageview", () => sent.length > 0);
      assert.deepEqual(
        own(sent[0], [
          "$current_url",
          "$referrer",
          "$referring_domain",
          "utm_source",
          "utm_campaign",
        ]),
        {
          $current_url: `${origin}/?utm_source=mail&utm_campaign=may+sale`,
          $referrer: "https://www.google.com/search?utm_source=news",
          $referring_domain: "www.google.com",
          utm_source: "mail",
          utm_campaign: "may sale",
        },
      );
      assert.doesNotMatch(JSON.stringify(sent), /visitor|jane|private/);
    },
  );
});

void test("a visitor posthog-js already knew stays the same visitor; an idle session ends", {
  timeout: 120_000,
}, async () => {
  const known = (idleMinutes: number, where: "localStorage" | "cookie") => {
    const at = `Date.now() - ${idleMinutes} * 60000`;
    const state = `JSON.stringify({ distinct_id: "known-visitor", $device_id: "known-device", $sesid: [${at}, "known-session", ${at}], $initial_person_info: { u: "https://x/?email=a" } })`;
    return where === "cookie"
      ? `document.cookie = "${STORE}=" + encodeURIComponent(${state}) + "; path=/";`
      : `if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem("${STORE}", ${state}); }`;
  };
  for (const [idle, where, sessionKept] of [
    [5, "localStorage", true],
    [31, "localStorage", false],
    [5, "cookie", true],
  ] as const)
    await withSession({ init: known(idle, where) }, async ({ page, sent }) => {
      await eventually("the pageview", () => sent.length > 0);
      const [first] = sent;
      assert.equal(first?.distinct_id, "known-visitor");
      assert.equal(first?.properties.$device_id, "known-device");
      const session = String(first?.properties.$session_id);
      if (sessionKept) assert.equal(session, "known-session", where);
      else assert.match(session, UUID_V7);
      const kept = await page.evaluate<string>(`localStorage.getItem("${STORE}")`);
      assert.deepEqual(Object.keys(JSON.parse(kept)).sort(), [
        "$device_id",
        "$sesid",
        "distinct_id",
      ]);
    });
});

void test("a crawler, an automated browser and a visitor who opted out send nothing", {
  timeout: 120_000,
}, async () => {
  const googlebot = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  for (const options of [
    { automated: true },
    { context: { userAgent: googlebot } },
    { init: `localStorage.setItem("__ph_opt_in_out_${KEY}", "0");` },
  ] satisfies SessionOptions[])
    await withSession(options, async ({ page, external, leave }) => {
      await page.click("#work");
      await leave();
      await page.waitForTimeout(1200);
      assert.deepEqual(external, [], JSON.stringify(options));
    });
});

void test("events PostHog could not take are sent again as the same events", {
  timeout: 120_000,
}, async () => {
  await withSession({ failures: 1 }, async ({ external, named }) => {
    // The server can answer the second request before the browser's report of it arrives here.
    await eventually(
      "the second attempt",
      () => named(POSTHOG_EVENTS.PAGEVIEW).length > 0 && external.length > 1,
    );
    assert.equal(external.length, 2);
    assert.equal(named(POSTHOG_EVENTS.PAGEVIEW).length, 1);
  });
});

void test("a page that cannot store anything still works and reports one visit", {
  timeout: 120_000,
}, async () => {
  const init = `Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied"); } });`;
  await withSession({ init }, async ({ page, sent, named }) => {
    await page.click("#work");
    await eventually("the click", () => named(POSTHOG_EVENTS.CTA_CLICKED).length > 0);
    assert.equal(new Set(sent.map((entry) => entry.distinct_id)).size, 1);
    assert.equal(new Set(sent.map((entry) => entry.properties.$session_id)).size, 1);
  });
});
