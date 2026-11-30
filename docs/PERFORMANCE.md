# Performance

How Trafika's speed is measured, the budgets it has to meet, and the numbers so far.

## Budgets

| What | Budget |
|---|---|
| Swipe, page turn, panel zoom, dragging a box | **no frame over 50 ms** in Chromium with the CPU 4× slower, at DPR 2. Firefox and WebKitGTK unthrottled on the reference laptop. |
| Canvas draws | **one draw per page whose content changed.** Swiping, turning and zooming change no content, so they draw nothing once neighbours are cached; dragging a box draws its page once, on release. |
| Startup JS | **≤ 350 kB gzip** |

## Running it

```sh
npm run perf              # perf build + Chromium and Firefox, median of 3 runs → table
npm run perf:webkitgtk    # perf build + WebKitGTK (the Linux app's engine), opens a window for ~1 min
node scripts/perf/table.mjs                       # print the table from perf-results/*.json again
```

The **perf build** (`vite build --mode perf`) is the production build, minified with production React, plus
the counters in `src/perf/probe.ts`. The published build is a plain `vite build`, where
`import.meta.env.MODE === "production"` and the probe and self-test are compiled out (checked: neither
`__trafikaPerf` nor the self-test chunk is in `dist/`).

Each scenario starts from the same demo issue: a new issue with the 9 photos in `docs/demo-photos`
dropped onto the window (13 slides, T1, 8 pages). Then, in order:

| Scenario | Input |
|---|---|
| open issue | Collection → Open issue |
| carousel drag ×3 | three mouse drags across the post, 60 % of its width each |
| wheel swipe | 15 horizontal wheel ticks over the post |
| next slide ×4 | the › button on the post, four times |
| page turn forward ×4 / back ×4 | the zine's Next / Previous button, front cover to back cover and back |
| drag a text box | drag the cover title 80 × 40 px in 20 steps |
| panel zoom | the zine's Zoom in button 8 times, then Zoom out 8 times. The 1.0.0 baseline used Ctrl+wheel, 10 ticks in and 10 out, before Ctrl+wheel became whole-app zoom. |

Measured per scenario: every frame interval (requestAnimationFrame), long tasks (Chromium only),
**draws** (`renderToCanvas` calls from `Surface`), **mounts** (new canvases) and where the scenario ended up
(slide and page), so a scenario that silently did nothing shows.

- **Chromium and Firefox** run in Playwright with real mouse and wheel input (`scripts/perf/run.mjs`),
  1536 × 864 CSS px (a 1080p laptop at 125 %) at DPR 2. The CPU slowdown is Chromium only; Firefox has no
  throttling, so its numbers are unthrottled.
- **WebKitGTK**: Playwright can't drive it, so `scripts/perf/webkitgtk.mjs` opens the perf build in
  WebKitGTK's own MiniBrowser with `?selftest`. `src/perf/selftest.ts` runs the same scenarios inside the
  page with synthetic events and posts the result back. MiniBrowser opens at its default window size and
  your monitor's scale, so this run is 1024 × 732 at DPR 1, not the size above.

### Profiling

```sh
npm run build:perf -- --minify false                                        # readable function names
node scripts/perf/run.mjs --browser chromium --profile --throttle 1   # CPU profile per scenario
node scripts/perf/run.mjs --browser chromium --trace --throttle 1     # browser trace per scenario
```

`--profile` prints the top functions and files by self time and saves `.cpuprofile` files to
`perf-results/profiles/` (DevTools → Performance → load). `--trace` saves Chromium traces to
`perf-results/traces/` (open in [ui.perfetto.dev](https://ui.perfetto.dev)) and prints the busiest
browser events. Profile **unthrottled**: Chromium's CPU throttle works by pausing the thread, and those
pauses show up as `(program)` time. Profiled runs write `perf-results/*.profiled.json` and never replace
the baseline.

### Profiling the Linux app (WebKitGTK)

The AppImage is a release build: no inspector, no counters. Build a debug app with the perf frontend
instead (Rust and the WebKitGTK dev packages from the README are needed):

```sh
npm run tauri build -- --debug --no-bundle --config '{"build":{"beforeBuildCommand":"npx vite build --mode perf"}}'
HOME=$(mktemp -d) ./src-tauri/target/debug/trafika     # throwaway home: test issues don't land in ~/Zines
```

1. Right-click anywhere → **Inspect Element** (debug builds have the WebKit inspector on).
2. **Timelines** tab → turn on *JavaScript & Events*, *Layout & Rendering* and *Rendering Frames* → ⏺.
3. Do the thing that feels slow, stop the recording. Frames over the 50 ms line show as tall bars;
   click one to see what ran in it.
4. Console: `__trafikaPerf` shows the counters; `__trafikaPerf.reset()` before an action, read after.

The same build overwrites `dist/` with the perf frontend; run `npm run build` before `npm run check:offline`.

## Baseline (1.0.0, before any fixes)

Reference machine: ThinkPad, Intel Core i5-8365U (4 cores, 8 threads), Manjaro, Wayland. Chromium
159 and Firefox 159 from Playwright 1.65.1, WebKitGTK 2.52.6 (system). Medians of 3 runs for Chromium
and Firefox; 1 run for WebKitGTK. ✗ = over budget.

| Scenario | draws | mounts | chromium 4×: worst frame · >50 ms · long tasks | firefox: worst frame · >50 ms | webkitgtk: worst frame · >50 ms |
| --- | --- | --- | --- | --- | --- |
| open issue | 13 | 13 | 200 ms ✗ · 2 · 2 (max 199 ms) | 17 ms · 0 | 83 ms ✗ · 1 |
| carousel drag ×3 | 78 | 7 | 83 ms ✗ · 5 · 5 (max 91 ms) | 18 ms · 0 | 81 ms ✗ · 7 |
| wheel swipe | 17 | 3 | 83 ms ✗ · 3 · 3 (max 88 ms) | 17 ms · 0 | 63 ms ✗ · 1 |
| next slide ×4 | 50 | 6 | 167 ms ✗ · 5 · 5 (max 164 ms) | 18 ms · 0 | 74 ms ✗ · 4 |
| page turn forward ×4 | 67 | 15 | 233 ms ✗ · 9 · 8 (max 238 ms) | 33 ms · 0 | 108 ms ✗ · 4 |
| page turn back ×4 | 67 | 15 | 250 ms ✗ · 8 · 8 (max 251 ms) | 17 ms · 0 | 86 ms ✗ · 4 |
| drag a text box | 304 | 0 | 333 ms ✗ · 21 · 21 (max 333 ms) | 17 ms · 0 | 86 ms ✗ · 20 |
| ctrl+wheel zoom (now: panel zoom) | 220 | 0 | 333 ms ✗ · 20 · 20 (max 342 ms) | 84 ms ✗ · 3 | 79 ms ✗ · 20 |

**Panel zoom (1.0.1).** Ctrl+wheel now zooms the whole app, and the panel zooms with its − / + buttons.
The new scenario waits for every step to finish drawing, so it isn't comparable with the Ctrl+wheel row
above: Chromium 4×, worst frame **1,800 ms**, 176 draws. Per step, the cost grows with the zoomed page
size, because the whole page is redrawn at full size even though only part of it is visible: 133 ms at
125 %, 817 ms at 381 %, 2,200 ms at 596 % (a 3145 × 4193 canvas, 13 megapixels). Phase 2 fixes this by
scaling the existing pixels during the gesture and drawing only the visible area afterwards.

Draw and mount counts are the same in Chromium and Firefox, and in WebKitGTK within its smaller
window. They never changed between runs. Worst-frame medians in Chromium moved by up to 40 % between two
sessions of 3 runs each (worst forward page turn: 383 ms, then 233 ms), so compare draws first and
frames second, and only from runs on the same machine.

**JS at startup:** one 1,743 kB file, **548 kB gzip** (budget 350 kB). What it is made of
(`scripts/perf/bundle.mjs`, minified bytes per package):

| Part | kB | share |
|---|---:|---:|
| bwip-js (barcodes) | 915 | 52 % |
| pdf-lib + pako + upng + standard fonts | 311 | 18 % |
| react-dom | 207 | 12 % |
| Trafika's own code (src/) | ≈ 126 | 7 % |
| @tauri-apps/api (unused on the web) | 19 | 1 % |

### What the numbers say

The cost is **how often canvases are redrawn**, not JavaScript. In an unthrottled Chromium profile,
JS (React, layout engine, renderer) is under 60 ms per scenario. A Chromium trace puts almost everything in
the main thread's `Commit`, where each redrawn canvas is handed to the compositor, plus
`OnDestroySharedImage` from throwing away resized backing stores: about **4.8 ms per draw** at DPR 2
(1,336 ms for the 280 draws of one text drag). In WebKitGTK the draw itself is the slow part: 1.4 s of
canvas drawing for the same drag, against 0.2 s in Firefox. So the same redraws that Firefox absorbs
drop frames in the Linux app on a laptop that isn't throttled at all.

Caveat: headless Chromium draws canvases in software. A real GPU is cheaper per draw; the number of
draws is the same.

The review's suspected causes, checked against these numbers:

| # | Suspected cause | Verdict | Evidence |
|---|---|---|---|
| 1 | `Surface` redraws on new `items`/size; `Post` mounts slides mid-drag | **confirmed** | 26 draws and 2–3 new canvases per swipe; 78 `Surface` renders per swipe |
| 2 | Carousel settle and zine page turn start in the same frame | **consistent, not isolated** | 12–13 draws per next-slide click (carousel and zine together). Phase 2 separates them and measures each. |
| 3 | `Flip` mounts fresh `PageView`s when a turn starts | **confirmed, plus one more** | ~4 new canvases and ~17 draws per turn. New: the back cover regenerates its barcode with bwip-js on every mount (131 ms of bwip-js in the 4× forward turns, the largest JS item there). |
| 4 | `Viewport` re-renders every child at the zoomed size per wheel tick | **confirmed** | 11 draws per wheel tick; text is laid out again each time (`measureText`, `layoutText` top the JS profile) |
| 5 | 29 `useStore()` calls without a selector | **confirmed, cost is indirect** | 29 calls (12 in Inspector, 3 in App). React itself is cheap here (≤ 24 ms per scenario unthrottled); the cost is the redraws these re-renders cause. |
| 6 | Text drag: `update()` per pointermove, `structuredClone`, every page redraws | **confirmed** | 14–15 draws per pointermove (280–304 for 20 moves); `clone` is only 4 ms, so the redraws are the cost, not the copy |
| 7 | pdf-lib and export code loaded at startup | **confirmed, but bwip-js is bigger** | bwip-js is 52 % of the bundle; pdf-lib and its dependencies 18 % |
