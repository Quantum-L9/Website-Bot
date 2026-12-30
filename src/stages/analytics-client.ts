// L9_META: layer=generated_site, role=analytics_client, status=active, version=1.0.0
//
// The analytics a compiled site ships: two static files, the same for every client (ADR-0026, amendment 1).
//
// - analyticsClientScript(): sends the contract's events to PostHog's public batch endpoint. It
//   replaces posthog-js, whose smallest build is larger than the whole JavaScript budget
//   (config/performance-budgets.json), and keeps what this site used of it: the visitor and session
//   ids, the event and property names, and the crawler filter.
// - webVitalsScript(): Google's web-vitals build, unchanged, and one line that hands each
//   measurement to the first file. It is a file of its own because the library uses syntax an old
//   browser cannot parse, and a file that does not parse runs nothing: lead tracking must not
//   depend on it.
//
// No `//` may appear in the emitted text: post-build validation reads it as an external address.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  POSTHOG_EVENTS,
  POSTHOG_LEGACY_EVENT_ALIASES,
  type PostHogEventName,
} from "@quantum-l9/bot-interop";

export const WEB_VITALS_PATH = "/l9-shell/vitals.js";

/**
 * The event a real visit's measurement is sent as. SEO-Bot already reads this name
 * (its src/modules/web-vitals). One event is one metric of one page load:
 *
 *   { metric_name, metric_id, unit, rating, navigation_type, page_path }
 *
 * and the value under the metric's lower-case name, in `unit`: `ms`, or `score` for CLS. A metric can
 * be sent again under the same `metric_id` when its value grew, and then the last one is the value.
 * `element` (a selector), `resource` (a URL without query) and `slowest_part` are optional. An absent
 * metric was not measured; it is never sent as zero.
 *
 * The name belongs in bot-interop's posthog-events.ts with the others. It is here because that
 * package has other changes in flight, and a second edit would fork the digest both bots compare.
 */
export const WEB_VITALS_EVENT = "web_vitals";
/** The metrics it can report, as the value property is named. */
export const WEB_VITAL_METRICS = ["lcp", "inp", "cls", "fcp", "ttfb"] as const;

/** The DOM event vitals.js hands a measurement over with. */
const VITAL_MEASURED = "l9:vital";

const WEB_VITALS_FILE = "web-vitals.attribution.iife.js";
/**
 * The bytes package.json's exact pin installs. Another release is another collector, so it changes
 * this line, and with it the stage's fingerprint and version.
 */
const WEB_VITALS_SHA256 = "42d0cfd64b5cf19408e19c0393ce59eef6cc09317e94faaca6d3a032d4112e48";

/**
 * One `capture(...)` call per name the event is published under: the canonical name from the shared
 * contract, plus its legacy alias with the property shape that alias always had, while the
 * dual-emit window in `POSTHOG_LEGACY_EVENT_ALIASES` is open. The names come from
 * the shared contract, so the site and SEO-Bot's queries cannot drift apart.
 */
function captureCalls(
  event: PostHogEventName | typeof WEB_VITALS_EVENT,
  propsExpression: string,
  legacyPropsExpression: string = propsExpression,
): string {
  const calls = [`capture(${JSON.stringify(event)}, ${propsExpression});`];
  const alias = event === WEB_VITALS_EVENT ? undefined : POSTHOG_LEGACY_EVENT_ALIASES[event];
  if (alias !== undefined)
    calls.push(`capture(${JSON.stringify(alias)}, ${legacyPropsExpression});`);
  return calls.join(" ");
}

/**
 * A query string or fragment can carry personal data (an address in a link from an email, a
 * search), so it never leaves the page: every URL in an event loses both, the utm parameters
 * excepted, and a utm value holding an address (a mail merge field) goes too. Advertising click ids
 * and search keywords are never read.
 */
const URL_FILTER = `
  var address = /@|%40/i;
  var campaign = /^utm_(source|medium|campaign|term|content|id)=/;
  function campaignPairs(query) {
    return query.split('&').filter(function(pair) { return campaign.test(pair) && !address.test(pair); });
  }
  function withoutQuery(url) {
    var parts = url.split('#')[0].split('?');
    var kept = campaignPairs(parts.slice(1).join('?'));
    return parts[0] + (kept.length ? '?' + kept.join('&') : '');
  }`;

/**
 * Visitor and session ids, under the localStorage name and shape posthog-js used, so a returning
 * visitor stays the same visitor. An id only its cookie still holds is carried over; the cookie
 * itself is no longer written. A session ends after 30 idle minutes or 24 hours, PostHog's limits,
 * and its id is a UUIDv7 made when it starts, which PostHog requires. Without storage the ids live
 * for one page.
 */
const IDENTITY = `
  var storeName = 'ph_' + key + '_posthog';
  var memory = {};
  function parsed(text) { try { return JSON.parse(text) || {}; } catch (e) { return {}; } }
  function stored() {
    try { return parsed(localStorage.getItem(storeName) || JSON.stringify(memory)); } catch (e) { return memory; }
  }
  function fromCookie() {
    try {
      var found = document.cookie.split('; ').filter(function(pair) { return pair.indexOf(storeName + '=') === 0; })[0];
      return found ? parsed(decodeURIComponent(found.slice(storeName.length + 1))) : {};
    } catch (e) { return {}; }
  }
  function uuid(now) {
    var bytes = crypto.getRandomValues(new Uint8Array(16));
    for (var i = 5, rest = now; i >= 0; i--) { bytes[i] = rest % 256; rest = Math.floor(rest / 256); }
    bytes[6] = bytes[6] & 15 | 112;
    bytes[8] = bytes[8] & 63 | 128;
    return Array.prototype.map.call(bytes, function(byte, i) {
      return (i === 4 || i === 6 || i === 8 || i === 10 ? '-' : '') + (byte + 256).toString(16).slice(1);
    }).join('');
  }
  function visit(now) {
    var state = stored();
    if (!state.distinct_id) state = fromCookie();
    var visitor = state.distinct_id || uuid(now);
    var session = state.$sesid;
    if (!Array.isArray(session) || !session[1] || now - session[0] > 18e5 || Math.abs(now - session[2]) > 864e5)
      session = [now, uuid(now), now];
    memory = { distinct_id: visitor, $device_id: state.$device_id || visitor, $sesid: [now, session[1], session[2]] };
    try { localStorage.setItem(storeName, JSON.stringify(memory)); } catch (e) {}
    return memory;
  }`;

/** Names are the ones posthog-js reports, so PostHog's own reports keep one set of values. */
const DEVICE = `
  function firstMatch(names) {
    for (var i = 0; i < names.length; i++) if (names[i][0].test(agent)) return names[i][1];
  }
  var touchMac = /Macintosh/.test(agent) && navigator.maxTouchPoints > 1;
  var tablet = touchMac || /iPad|Tablet/i.test(agent) || (/Android/.test(agent) && !/Mobile/.test(agent));
  var device = {
    $device_type: tablet ? 'Tablet' : /Mobi|iPhone|iPod|Android/.test(agent) ? 'Mobile' : 'Desktop',
    $browser: firstMatch([[/Edg(e|A|iOS)?[/]/, 'Microsoft Edge'], [/OPR[/]|Opera/, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'],
      [/FxiOS/, 'Firefox iOS'], [/Firefox/, 'Firefox'], [/CriOS/, 'Chrome iOS'], [/Chrome/, 'Chrome'], [/Mobile.*Safari/, 'Mobile Safari'], [/Safari/, 'Safari']]),
    $os: touchMac ? 'iOS' : firstMatch([[/Windows/, 'Windows'], [/iPhone|iPad|iPod/, 'iOS'], [/Android/, 'Android'],
      [/Macintosh/, 'Mac OS X'], [/CrOS/, 'Chrome OS'], [/Linux/, 'Linux']])
  };`;

/**
 * Events wait up to a second to share a request and are sent at once when the page is left, where
 * only a beacon survives. A string body is text/plain, which needs no CORS preflight; PostHog reads
 * it as JSON whatever its type. Each event carries its own uuid, so a retried one counts once.
 */
const DELIVERY = `
  var queue = [], timer, leaving = false;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!queue.length) return;
    var batch = queue;
    queue = [];
    var body = JSON.stringify({ api_key: key, sent_at: new Date().toISOString(), batch: batch.map(function(entry) { return entry.event; }) });
    if (leaving && navigator.sendBeacon && navigator.sendBeacon(host + '/batch/', body)) return;
    fetch(host + '/batch/', { method: 'POST', body: body, keepalive: true, credentials: 'omit' })
      .then(function(response) { if (response.status >= 500) throw response; })
      .catch(function() {
        queue = batch.filter(function(entry) { return ++entry.tries < 3; }).concat(queue);
        if (queue.length && !timer) timer = setTimeout(flush, 3000);
      });
  }
  function capture(name, own, session) {
    try {
      var now = Date.now();
      var state = session || visit(now);
      var from = document.referrer;
      var properties = {
        $session_id: Math.abs(now - state.$sesid[2]) > 864e5 ? undefined : state.$sesid[1],
        $device_id: state.$device_id, $current_url: withoutQuery(location.href), $host: location.host, $pathname: location.pathname,
        $referrer: from ? withoutQuery(from) : '$direct', $referring_domain: from ? from.split('/')[2] : '$direct',
        $screen_width: screen.width, $screen_height: screen.height, $viewport_width: innerWidth, $viewport_height: innerHeight,
        $lib: 'l9-shell', $lib_version: '1.0.0', $process_person_profile: false
      };
      campaignPairs(location.search.slice(1)).forEach(function(pair) {
        var at = pair.indexOf('=');
        try { properties[pair.slice(0, at)] = decodeURIComponent(pair.slice(at + 1).replace(/[+]/g, ' ')); } catch (e) {}
      });
      [device, own].forEach(function(more) { Object.keys(more).forEach(function(name) { properties[name] = more[name]; }); });
      queue.push({ tries: 0, event: { event: name, uuid: uuid(now), distinct_id: state.distinct_id, timestamp: new Date(now).toISOString(), properties: properties } });
      if (leaving) flush();
      else if (!timer) timer = setTimeout(flush, 1000);
      return state;
    } catch (e) {}
  }`;

/**
 * One event per metric and page load, in the shape of the shared contract. `metric_id` is the
 * library's own id: a metric that grew is reported again under the same id, and the last report is
 * its value. A page that was never seen reports nothing, and a report belongs to the session that
 * loaded the page, not to one a tab left open would start.
 */
const VITALS = `
  function longest(parts) {
    return Object.keys(parts).reduce(function(top, name) { return parts[name] > (parts[top] || 0) ? name : top; }, undefined);
  }
  document.addEventListener(${JSON.stringify(VITAL_MEASURED)}, function(measured) {
    var metric = measured.detail, seen = metric.attribution || {}, layout = metric.name === 'CLS';
    var props = {
      metric_name: metric.name, metric_id: metric.id, unit: layout ? 'score' : 'ms', rating: metric.rating,
      navigation_type: metric.navigationType, page_path: location.pathname,
      element: seen.target || seen.interactionTarget || seen.largestShiftTarget || undefined,
      resource: /^https?:/.test(seen.url) ? withoutQuery(seen.url).slice(0, 300) : undefined,
      slowest_part: longest(metric.name === 'LCP' ? {
        time_to_first_byte: seen.timeToFirstByte, resource_load_delay: seen.resourceLoadDelay,
        resource_load_duration: seen.resourceLoadDuration, element_render_delay: seen.elementRenderDelay
      } : metric.name === 'INP' ? {
        input_delay: seen.inputDelay, processing_duration: seen.processingDuration, presentation_delay: seen.presentationDelay
      } : {})
    };
    props[metric.name.toLowerCase()] = layout ? Math.round(metric.value * 1e4) / 1e4 : Math.round(metric.value);
    if (loaded) ${captureCalls(WEB_VITALS_EVENT, "props, loaded")}
  });`;

/**
 * Every custom event carries `page_path`; scroll depth is an integer percent sent once per page
 * when the document is hidden, and a page too short to scroll counts as fully read rather than as
 * 0%. Legacy aliases keep their pre-contract shape (`{ label, page }`, `{ formId, page }`).
 *
 * Where a call to action leads is a path of this site, or a word: a telephone number, an email
 * address and another site's address are never sent as a destination. An action that stands beside
 * its section's copy belongs to that section. Forms ship without an id of their own, so the block
 * around one names it. An id is read as an attribute because a field named "id" hides `form.id`.
 */
const INTERACTIONS = `
  function destinationOf(el) {
    if (!el.href) return undefined;
    if (!/^https?:$/.test(el.protocol)) return el.protocol.slice(0, -1) || undefined;
    return el.host === location.host ? el.pathname : 'external';
  }
  function regionOf(el) {
    var block = el.closest('[data-section], section');
    var section = block && (block.hasAttribute('data-section') ? block : block.querySelector('[data-section]'));
    var landmark = el.closest('nav, header, footer, main');
    return section ? section.getAttribute('data-section') : landmark ? landmark.tagName.toLowerCase() : undefined;
  }
  document.addEventListener('DOMContentLoaded', function() {
    var pagePath = window.location.pathname;
    document.querySelectorAll('a[href^="tel:"], a[href^="mailto:"], a[data-cta], button[data-cta]').forEach(function(el) {
      el.addEventListener('click', function() {
        var props = { label: (el.textContent || '').trim(), page_path: pagePath, destination: destinationOf(el), region: regionOf(el) };
        var legacyProps = { label: props.label, page: pagePath };
        ${captureCalls(POSTHOG_EVENTS.CTA_CLICKED, "props", "legacyProps")}
      });
    });
    document.querySelectorAll('form').forEach(function(form) {
      form.addEventListener('submit', function() {
        var named = form.closest('[id]');
        var props = { form_id: named ? named.getAttribute('id') : 'unknown', page_path: pagePath };
        var legacyProps = { formId: props.form_id, page: pagePath };
        ${captureCalls(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED, "props", "legacyProps")}
      });
    });
    var maxScroll = 0, ticking = false, scrollDepthSent = false;
    window.addEventListener('scroll', function() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(function() {
        var scrollable = document.documentElement.scrollHeight - window.innerHeight;
        var ratio = scrollable > 0 ? window.scrollY / scrollable : 1;
        if (ratio > maxScroll) maxScroll = ratio;
        ticking = false;
      });
    }, { passive: true });
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState !== 'hidden' || scrollDepthSent) return;
      scrollDepthSent = true;
      var scrollable = document.documentElement.scrollHeight - window.innerHeight;
      var depth = scrollable > 0 ? Math.min(maxScroll, 1) : 1;
      var props = { scroll_depth: Math.round(depth * 100), page_path: pagePath };
      ${captureCalls(POSTHOG_EVENTS.SCROLL_DEPTH, "props")}
    });
  });`;

/**
 * Crawlers, link previews and automated browsers send nothing, as with posthog-js, and so does a
 * browser that holds posthog-js's opt-out. The measurement file is requested before that decision:
 * the performance budgets are measured with an automated browser and must count what a visitor
 * downloads. The pageview waits until the page is first seen, so a prerendered page that is never
 * opened is not a visit.
 */
export function analyticsClientScript(): string {
  return `/* L9_META: layer=generated_site, role=analytics_bootstrap, status=generated, version=3.0.0 */
(function () {
  var self = document.currentScript;
  if (!self) return;
  var key = self.getAttribute('data-posthog-key');
  var host = self.getAttribute('data-posthog-host');
  if (!key || !host) return;
  var vitals = document.createElement('script');
  vitals.src = ${JSON.stringify(WEB_VITALS_PATH)};
  document.head.appendChild(vitals);
  var agent = navigator.userAgent || '';
  var crawler = /bot\\b|crawl|spider|slurp|lighthouse|headless|lightpanda|cypress|prerender|screaming frog|sitebulb|siteaudit|hubspot|nessus|facebookexternal|facebookcatalog|meta-external|ia_archiver|yandex[.]com|bingpreview|vercel-screenshot|google-|googleother|googleweblight|google favicon|google web preview|chatgpt-user/i;
  if (navigator.webdriver || (crawler.test(agent) && !/cubot/i.test(agent))) return;
  try { if (localStorage.getItem('__ph_opt_in_out_' + key) === '0') return; } catch (e) {}
${URL_FILTER}
${IDENTITY}
${DEVICE}
${DELIVERY}
  var loaded;
  function pageview() {
    if (loaded || document.visibilityState !== 'visible') return;
    loaded = ${captureCalls(POSTHOG_EVENTS.PAGEVIEW, "{ title: document.title }")}
  }
${VITALS}
${INTERACTIONS}
  pageview();
  document.addEventListener('visibilitychange', pageview);
  window.addEventListener('visibilitychange', function() {
    leaving = document.visibilityState === 'hidden';
    if (leaving) flush();
  });
  window.addEventListener('pagehide', function() { leaving = true; flush(); });
  window.addEventListener('pageshow', function() { leaving = false; });
})();
`;
}

/** Google's published attribution build (Apache-2.0), read from the pinned dependency. */
export function webVitalsScript(): string {
  const entry = createRequire(import.meta.url).resolve("web-vitals/attribution");
  const library = readFileSync(join(dirname(entry), WEB_VITALS_FILE), "utf-8");
  const digest = createHash("sha256").update(library).digest("hex");
  if (digest !== WEB_VITALS_SHA256)
    throw new Error(
      `web-vitals is not the pinned collector (expected sha256 ${WEB_VITALS_SHA256}, installed ${digest}); run npm ci, or accept the new release in src/stages/analytics-client.ts`,
    );
  return `/* L9_META: layer=generated_site, role=web_vitals_collector, status=generated, version=1.0.0 */
/* web-vitals 6.2.3, Copyright Google LLC, SPDX-License-Identifier: Apache-2.0 */
(function () {
${library.replace(/^\/\/# sourceMappingURL=.*$/m, "").trim()}
  function report(metric) {
    document.dispatchEvent(new CustomEvent(${JSON.stringify(VITAL_MEASURED)}, { detail: metric }));
  }
  [webVitals.onLCP, webVitals.onINP, webVitals.onCLS, webVitals.onFCP, webVitals.onTTFB].forEach(function(observe) { observe(report); });
})();
`;
}
