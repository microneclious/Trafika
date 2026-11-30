/**
 * Zooming the whole interface, and the pixel scale canvases render at.
 *
 * Web: the browser's own zoom (Ctrl +/−/0, Ctrl+wheel) scales everything; we only follow
 * devicePixelRatio so canvases redraw sharp. Desktop: WebKitGTK has no built-in zoom keys, so
 * Ctrl +/−/0 and Ctrl+wheel call the webview's zoom here, and the level is remembered.
 */
import { platform } from "../platform";

const KEY = "trafika:ui-zoom";
const MIN = 0.5, MAX = 2;
const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

let zoom = 1;
/** WebKit's page zoom may leave devicePixelRatio alone; then canvases add the zoom themselves. */
let extra = 1;
let baseDpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** Device pixels per CSS pixel, including desktop UI zoom. Canvases render at width × this. */
export const renderScale = () => (window.devicePixelRatio || 1) * extra;
export function onRenderScaleChange(f: () => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

// browser zoom and moving the window to another monitor change devicePixelRatio. Browsers report it
// through a resolution media query and/or a resize event, depending on the engine; check on both.
let lastDpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
function dprCheck() {
  const dpr = window.devicePixelRatio || 1;
  if (dpr === lastDpr) return;
  lastDpr = dpr;
  if (zoom === 1) baseDpr = dpr;
  changed();
}
function watchDpr() {
  window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => { dprCheck(); watchDpr(); }, { once: true });
}

const frames = (n: number) => new Promise<void>((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

let pending: number | null = null, applying = false;
async function apply(z: number) {
  const set = platform.setUiZoom;
  if (!set) return;
  pending = Math.min(MAX, Math.max(MIN, Math.round(z * 100) / 100));
  if (applying) return; // the running apply picks up the latest value
  applying = true;
  while (pending !== null) {
    const next = pending;
    pending = null;
    zoom = next;
    await set(next).catch(() => {});
    await frames(2);
    const dpr = window.devicePixelRatio || 1;
    lastDpr = dpr;
    extra = Math.abs(dpr - baseDpr * next) < 0.02 ? 1 : next;
    changed();
  }
  applying = false;
  try { localStorage.setItem(KEY, String(zoom)); } catch { /* private mode */ }
}

const step = (dir: 1 | -1) => {
  const i = STEPS.findIndex((s) => s >= zoom - 0.001);
  const at = i < 0 ? STEPS.length - 1 : i;
  const exact = Math.abs(STEPS[at] - zoom) < 0.001;
  return STEPS[Math.min(STEPS.length - 1, Math.max(0, dir > 0 ? at + (exact ? 1 : 0) : at - 1))];
};

/** Call once at startup. */
export function installUiZoom() {
  watchDpr();
  window.addEventListener("resize", dprCheck);
  if (!platform.setUiZoom) return;
  let saved = 1;
  try { saved = Number(localStorage.getItem(KEY)) || 1; } catch { /* private mode */ }
  if (saved !== 1) void apply(saved);
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.key === "=" || e.key === "+") { e.preventDefault(); void apply(step(1)); }
    else if (e.key === "-" || e.key === "_") { e.preventDefault(); void apply(step(-1)); }
    else if (e.key === "0") { e.preventDefault(); void apply(1); }
  });
  window.addEventListener("wheel", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    void apply((pending ?? zoom) * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
}
