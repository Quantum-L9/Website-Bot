// L9_META: layer=validation, role=lab_vitals_observers, status=active, version=1.0.0
//
// Lab vitals as the W6 evidence harness measures them (moved unchanged from scripts/c11/evidence.ts
// for Campaign 15 L6, so the performance-budget stage and the harness share one implementation):
// the buffered LCP and layout-shift observers installed before the page's own code, the
// expression that reads them back, and Chromium's session-window CLS.

export interface LayoutShift {
  value: number;
  time: number;
}

/**
 * Cumulative Layout Shift as Chromium defines it: the largest session window,
 * where a window closes after a 1 s gap between shifts or at 5 s total.
 * Shifts after recent input are excluded before this function is called.
 */
export function clsFromShifts(shifts: readonly LayoutShift[]): number {
  let best = 0;
  let current = 0;
  let windowStart = Number.NEGATIVE_INFINITY;
  let previous = Number.NEGATIVE_INFINITY;
  for (const shift of [...shifts].sort((a, b) => a.time - b.time)) {
    if (shift.time - previous > 1000 || shift.time - windowStart > 5000) {
      current = 0;
      windowStart = shift.time;
    }
    current += shift.value;
    previous = shift.time;
    best = Math.max(best, current);
  }
  return Number(best.toFixed(6));
}

/** Installed before the page's own code; buffered observers also see earlier entries. */
export const VITALS_INIT_SCRIPT = `(() => {
  if (window.__c11Vitals) return;
  const state = { lcp: null, lcp_element: null, lcp_size: null, shifts: [], errors: [] };
  Object.defineProperty(window, "__c11Vitals", { value: state });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.lcp = entry.renderTime || entry.loadTime || entry.startTime;
        state.lcp_size = entry.size;
        const el = entry.element;
        state.lcp_element = el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") : null;
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch (error) { state.errors.push("lcp: " + String(error)); }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) state.shifts.push({ value: entry.value, time: entry.startTime });
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch (error) { state.errors.push("cls: " + String(error)); }
})();`;

export const VITALS_READ_EXPRESSION = `(() => {
  const state = window.__c11Vitals;
  const nav = performance.getEntriesByType("navigation")[0];
  return {
    lcp: state ? state.lcp : null,
    lcp_element: state ? state.lcp_element : null,
    lcp_size: state ? state.lcp_size : null,
    shifts: state ? state.shifts : [],
    errors: state ? state.errors : ["vitals observer not installed"],
    dom_content_loaded_ms: nav ? nav.domContentLoadedEventEnd : null,
    load_ms: nav ? nav.loadEventEnd : null,
    transfer_bytes: performance.getEntriesByType("resource").reduce((sum, r) => sum + (r.transferSize || 0), nav ? nav.transferSize || 0 : 0),
  };
})()`;

export interface RawVitals {
  lcp: number | null;
  lcp_element: string | null;
  lcp_size: number | null;
  shifts: LayoutShift[];
  errors: string[];
  dom_content_loaded_ms: number | null;
  load_ms: number | null;
  transfer_bytes: number;
}
