#!/usr/bin/env node
// Perf harness: drives the real web build in Chromium and Firefox and measures what it feels like.
//
//   npm run perf                       build the perf bundle, run both browsers, print the table
//   node scripts/perf/run.mjs --runs 3                medians of 3 runs (what docs/PERFORMANCE.md uses)
//   node scripts/perf/run.mjs --browser firefox --throttle 1
//   node scripts/perf/run.mjs --url http://localhost:1420   measure a running dev server instead
//   npm run build:perf -- --minify false && node scripts/perf/run.mjs --browser chromium --profile
//       CPU profile per scenario: top self-time functions by source file, and .cpuprofile files in
//       perf-results/profiles/ (open them in Chrome DevTools → Performance)
//   node scripts/perf/run.mjs --browser chromium --trace
//       browser trace per scenario (layout, paint, canvas raster, GC…) in perf-results/traces/, with the
//       busiest renderer events printed. Open the .json in https://ui.perfetto.dev
//
// The perf bundle (`vite build --mode perf`) is the production build plus the counters in
// src/perf/probe.ts. Results go to perf-results/<browser>.json. See docs/PERFORMANCE.md.
import { spawn } from "node:child_process";
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, firefox } from "@playwright/test";
import { report } from "./table.mjs";

// --name value, or a bare --flag (true)
const args = {};
process.argv.slice(2).forEach((a, i, all) => {
  if (a.startsWith("--")) args[a.slice(2)] = all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true;
});
const BROWSERS = (args.browser ?? "chromium,firefox").split(",");
const THROTTLE = Number(args.throttle ?? 4);
const RUNS = Number(args.runs ?? 1); // with more than one, every number is the median across runs
const VIEW = { width: 1536, height: 864 }; // a 1080p laptop at 125 % scaling, in CSS px
const DPR = 2;
const PHOTOS = resolve("docs/demo-photos");
const OUT = resolve("perf-results");

// ---------- in-page recorder: every rAF timestamp and every long task, from the first byte ----------
const RECORDER = () => {
  const rec = { frames: [], long: [] };
  window.__rec = rec;
  const loop = (t) => { rec.frames.push(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) rec.long.push([e.startTime, e.duration]); })
      .observe({ type: "longtask", buffered: true });
  } catch { /* Firefox and WebKit have no long-task API */ }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function serve() {
  if (args.url) return { url: args.url, stop() {} };
  const port = 4317;
  const p = spawn("npx", ["vite", "preview", "--outDir", "dist-perf", "--port", String(port), "--strictPort"], { stdio: "pipe" });
  await new Promise((ok, fail) => {
    p.stdout.on("data", (d) => String(d).includes(String(port)) && ok());
    p.on("exit", (c) => fail(new Error(`vite preview exited (${c}). Run npm run build:perf first.`)));
  });
  return { url: `http://localhost:${port}/`, stop: () => p.kill() };
}

/** Wait until no canvas has been drawn for `quiet` ms. */
async function settle(page, quiet = 600, max = 15000) {
  const end = Date.now() + max;
  let last = -1, since = Date.now();
  while (Date.now() < end) {
    const d = await page.evaluate(() => window.__trafikaPerf?.draws ?? 0);
    if (d !== last) { last = d; since = Date.now(); } else if (Date.now() - since >= quiet) return;
    await sleep(100);
  }
}

let profiler = null; // CDP session when --profile (Chromium)
let bundle = null; // { name, modules: [[line, path]] } to map samples back to source files

async function profileSummary(name, profile) {
  mkdirSync(join(OUT, "profiles"), { recursive: true });
  writeFileSync(join(OUT, "profiles", `${name.replace(/[^a-z0-9]+/gi, "-")}.cpuprofile`), JSON.stringify(profile));
  const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i + 1] ?? 0) / 1000));
  const moduleOf = (line) => { let m = "?"; for (const [l, p] of bundle?.modules ?? []) { if (l > line) break; m = p; } return m; };
  const fns = new Map(), mods = new Map();
  for (const [id, ms] of self) {
    const f = byId.get(id).callFrame;
    const where = f.url ? (bundle && f.url.endsWith(bundle.name) ? moduleOf(f.lineNumber) : f.url.split("/").pop()) : "";
    const key = `${f.functionName || "(anonymous)"}${where ? ` · ${where}` : ""}`;
    fns.set(key, (fns.get(key) ?? 0) + ms);
    const mod = where ? where.replace(/^node_modules\/((?:@[^/]+\/)?[^/]+).*/, "$1") : f.functionName;
    mods.set(mod, (mods.get(mod) ?? 0) + ms);
  }
  const top = (m, n) => [...m].filter(([k]) => !/^\((idle|program)\)$/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${Math.round(v)} ms ${k}`);
  console.log(`      by file:     ${top(mods, 6).join(" · ")}`);
  console.log(`      by function: ${top(fns, 6).join(" · ")}`);
}

let tracing = null; // { browser } when --trace (Chromium)
function traceSummary(name, trace) {
  mkdirSync(join(OUT, "traces"), { recursive: true });
  writeFileSync(join(OUT, "traces", `${name.replace(/[^a-z0-9]+/gi, "-")}.json`), JSON.stringify(trace));
  const ev = trace.traceEvents ?? trace;
  const threads = new Map(ev.filter((e) => e.name === "thread_name").map((e) => [`${e.pid}:${e.tid}`, e.args.name]));
  // self time of complete events on the renderer main thread and the compositor/raster threads
  const by = new Map();
  for (const t of ["CrRendererMain", "Compositor", "CompositorTileWorker1", "CompositorTileWorker2", "VizCompositorThread", "CrGpuMain"]) {
    const xs = ev.filter((e) => e.ph === "X" && e.dur && threads.get(`${e.pid}:${e.tid}`) === t).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const stack = [];
    for (const e of xs) {
      while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
      const k = `${t === "CrRendererMain" ? "main" : t}: ${e.name}`;
      by.set(k, (by.get(k) ?? 0) + e.dur / 1000);
      if (stack.length) { const pk = `${t === "CrRendererMain" ? "main" : t}: ${stack.at(-1).name}`; by.set(pk, (by.get(pk) ?? 0) - e.dur / 1000); }
      stack.push(e);
    }
  }
  const top = [...by].filter(([k]) => !/RunTask|ThreadControllerImpl|ThreadPool_RunTask/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log(`      trace (self ms): ${top.map(([k, v]) => `${Math.round(v)} ${k}`).join(" · ")}`);
}

async function measure(page, name, run) {
  await settle(page);
  if (profiler) await profiler.send("Profiler.start");
  if (tracing) await tracing.browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink", "cc", "gpu", "v8"] });
  const t0 = await page.evaluate(() => { window.__trafikaPerf?.reset(); return performance.now(); });
  const w0 = Date.now();
  await run();
  await settle(page, 500);
  const r = await page.evaluate((t0) => {
    const t1 = performance.now();
    const f = window.__rec.frames.filter((t) => t >= t0 && t <= t1);
    const gaps = f.slice(1).map((t, i) => t - f[i]);
    const long = window.__rec.long.filter(([s]) => s >= t0 && s <= t1).map(([, d]) => d);
    const p = window.__trafikaPerf ?? { draws: 0, drawMs: 0, resets: 0, mounts: 0, renders: 0 };
    return {
      ms: Math.round(t1 - t0),
      frames: f.length,
      maxFrame: Math.round(Math.max(0, ...gaps)),
      slowFrames: gaps.filter((g) => g > 50).length,
      jank: gaps.filter((g) => g > 1000 / 60 * 2).length,
      longTasks: long.length,
      maxLong: Math.round(Math.max(0, ...long)),
      draws: p.draws, drawMs: Math.round(p.drawMs), resets: p.resets, mounts: p.mounts, renders: p.renders,
      ended: `${document.querySelector(".post-head .count")?.textContent ?? "?"} · ${document.querySelector('section[aria-label="Zine"] .pager')?.textContent ?? "?"}`,
    };
  }, t0);
  r.wallMs = Date.now() - w0;
  const prof = profiler ? (await profiler.send("Profiler.stop")).profile : null;
  console.log(`  ${name.padEnd(22)} max frame ${String(r.maxFrame).padStart(4)} ms · >50 ms ${String(r.slowFrames).padStart(3)} · long tasks ${r.longTasks} (max ${r.maxLong}) · draws ${r.draws} · mounts ${r.mounts} · ended ${r.ended}`);
  if (prof) await profileSummary(name, prof);
  if (tracing) traceSummary(name, JSON.parse(String(await tracing.browser.stopTracing())));
  return [name, r];
}

const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; };

async function runBrowser(type, url) {
  const browser = await type.launch({ headless: !args.headed });
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: DPR });
  await ctx.addInitScript(RECORDER);
  const page = await ctx.newPage();
  const name = type.name();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  // startup: JS fetched before the app is usable, raw and gzipped (vite preview doesn't compress)
  const js = { raw: 0, gzip: 0, files: [] };
  page.on("response", async (res) => {
    if (res.request().resourceType() !== "script") return;
    const body = await res.body().catch(() => null);
    if (!body) return;
    js.raw += body.length; js.gzip += gzipSync(body, { level: 9 }).length; js.files.push(new URL(res.url()).pathname);
  });
  await page.goto(url);
  await page.getByRole("button", { name: "New issue" }).first().click();

  // demo issue: the 9 demo photos, default template. Dropped onto the window (the app's real drop
  // path) because Playwright's Firefox fires `cancel` instead of `change` on intercepted file pickers.
  const photos = readdirSync(PHOTOS).filter((f) => f.endsWith(".jpg")).sort()
    .map((f) => ({ name: f, b64: readFileSync(join(PHOTOS, f)).toString("base64") }));
  await page.getByRole("button", { name: "Add photos" }).waitFor();
  await page.evaluate((photos) => {
    const dt = new DataTransfer();
    for (const p of photos) dt.items.add(new File([Uint8Array.from(atob(p.b64), (c) => c.charCodeAt(0))], p.name, { type: "image/jpeg" }));
    for (const t of ["dragenter", "dragover", "drop"]) window.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, photos);
  await page.getByText(/Added 9 photos/).waitFor({ timeout: 30000 });
  await settle(page, 1000);

  let cdp = null;
  if (name === "chromium" && THROTTLE > 1) {
    cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
  }
  if (name === "chromium" && args.trace) tracing = { browser };
  if (name === "chromium" && args.profile) {
    profiler = cdp ?? (await ctx.newCDPSession(page));
    await profiler.send("Profiler.enable");
    await profiler.send("Profiler.setSamplingInterval", { interval: 200 });
    const file = readdirSync(resolve("dist-perf/assets")).find((f) => /^index-.*\.js$/.test(f));
    const lines = readFileSync(resolve("dist-perf/assets", file), "utf8").split("\n");
    bundle = { name: file, modules: lines.flatMap((l, i) => (/^\/\/ (src|node_modules)\//.test(l) ? [[i, l.slice(3)]] : [])) };
  }
  const results = [];
  const feed = page.locator('section[aria-label="Feed"]');
  const zine = page.locator('section[aria-label="Zine"]');
  const media = feed.locator(".post-media");

  results.push(await measure(page, "open issue", async () => {
    await page.getByRole("link", { name: "Collection" }).click();
    await page.getByRole("button", { name: "Open issue" }).click();
    await media.locator("canvas").first().waitFor();
  }));

  results.push(await measure(page, "carousel drag ×3", async () => {
    for (let i = 0; i < 3; i++) {
      const c = await center(media);
      await page.mouse.move(c.x + c.w * 0.3, c.y);
      await page.mouse.down();
      for (let s = 1; s <= 12; s++) { await page.mouse.move(c.x + c.w * 0.3 - (c.w * 0.6 * s) / 12, c.y); await sleep(16); }
      await page.mouse.up();
      await sleep(600);
    }
  }));

  results.push(await measure(page, "wheel swipe", async () => {
    const c = await center(media);
    await page.mouse.move(c.x, c.y);
    for (let s = 0; s < 15; s++) { await page.mouse.wheel(30, 0); await sleep(16); }
    await sleep(600);
  }));

  results.push(await measure(page, "next slide ×4", async () => {
    for (let i = 0; i < 4; i++) { await media.locator(".swipe.r").click(); await sleep(450); }
  }));

  // back to the front cover before turning pages
  await zine.locator(".panel-head h2").click(); // make the zine the active panel
  while (await zine.locator(".pager").innerText().then((t) => !/Front cover/.test(t))) {
    await zine.getByRole("button", { name: "Previous", exact: true }).click();
    await sleep(700);
  }

  results.push(await measure(page, "page turn forward ×4", async () => {
    for (let i = 0; i < 4; i++) { await zine.getByRole("button", { name: "Next", exact: true }).click(); await sleep(700); }
  }));
  results.push(await measure(page, "page turn back ×4", async () => {
    for (let i = 0; i < 4; i++) { await zine.getByRole("button", { name: "Previous", exact: true }).click(); await sleep(700); }
  }));

  results.push(await measure(page, "drag a text box", async () => {
    const box = zine.locator(".layer-box").first();
    const c = await center(box);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    for (let s = 1; s <= 20; s++) { await page.mouse.move(c.x + s * 4, c.y - s * 2); await sleep(16); }
    await page.mouse.up();
  }));

  // 1.0.0 zoomed the panel with Ctrl+wheel (20 ticks); since 1.0.1 Ctrl+wheel zooms the whole app and
  // the panel has − / + buttons. 8 steps in and 8 out at ×1.25 covers the same range.
  results.push(await measure(page, "panel zoom", async () => {
    for (let s = 0; s < 8; s++) { await zine.getByRole("button", { name: "Zoom in" }).click(); await sleep(60); }
    for (let s = 0; s < 8; s++) { await zine.getByRole("button", { name: "Zoom out" }).click(); await sleep(60); }
  }));

  if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  profiler = null; tracing = null;
  const version = browser.version();
  await browser.close();
  return { browser: name, version, throttle: name === "chromium" ? THROTTLE : 1, dpr: DPR, viewport: VIEW, js, errors, results: Object.fromEntries(results) };
}

function median(runs) {
  if (runs.length === 1) return runs[0];
  const mid = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const out = { ...runs[0], runs: runs.length, errors: runs.flatMap((r) => r.errors) };
  out.results = Object.fromEntries(Object.entries(runs[0].results).map(([n, r0]) => [n, Object.fromEntries(Object.entries(r0)
    .map(([k, v]) => [k, typeof v === "number" ? mid(runs.map((r) => r.results[n][k])) : v]))]));
  return out;
}

const srv = await serve();
mkdirSync(OUT, { recursive: true });
const all = [];
try {
  for (const b of BROWSERS) {
    const type = { chromium, firefox }[b];
    if (!type) throw new Error(`unknown browser ${b}`);
    console.log(`\n${b}${b === "chromium" ? ` (CPU ${THROTTLE}× slower)` : " (no CPU throttle: Firefox has none)"}, DPR ${DPR}, ${VIEW.width}×${VIEW.height}`);
    const runs = [];
    for (let i = 0; i < RUNS; i++) { if (RUNS > 1) console.log(`  run ${i + 1}/${RUNS}`); runs.push(await runBrowser(type, srv.url)); }
    const r = median(runs);
    if (r.errors.length) console.log("  page errors:", r.errors);
    // a profiled run is slower and usually unminified: never let it replace the baseline numbers
    writeFileSync(join(OUT, `${b}${args.profile || args.trace ? ".profiled" : ""}.json`), JSON.stringify(r, null, 2));
    all.push(r);
  }
} finally {
  srv.stop();
}
if (!args.profile && !args.trace) console.log("\n" + report());
console.log(`\nJS at startup: ${all.map((b) => `${b.browser} ${(b.js.raw / 1000).toFixed(0)} kB (${(b.js.gzip / 1000).toFixed(0)} kB gzip, ${b.js.files.length} file${b.js.files.length === 1 ? "" : "s"})`).join(", ")}`);
