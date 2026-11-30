/**
 * In-page perf run for engines Playwright can't drive here (WebKitGTK, i.e. the Linux app's engine).
 * Loaded only in perf/dev builds with `?selftest` in the URL; scripts/perf/webkitgtk.mjs serves the
 * build, opens it in WebKitGTK's MiniBrowser and collects the result. Input is synthetic (dispatched
 * events), so it measures the app's work, not the browser's input pipeline.
 */
import { perf } from "./probe";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames: number[] = [];
const loop = (t: number) => { frames.push(t); requestAnimationFrame(loop); };

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
async function waitFor<T>(get: () => T | null | undefined | false, ms = 30000): Promise<T> {
  const end = performance.now() + ms;
  for (;;) {
    const v = get();
    if (v) return v;
    if (performance.now() > end) throw new Error("selftest: timed out waiting");
    await sleep(50);
  }
}
const byText = (sel: string, text: RegExp, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLElement>(sel)].find((e) => text.test(e.textContent ?? ""));
const byLabel = (root: ParentNode, label: string) => $<HTMLButtonElement>(`button[aria-label="${label}"]`, root);

async function settle(quiet = 600) {
  let last = -1, since = performance.now();
  const end = since + 15000;
  while (performance.now() < end) {
    const d = perf().draws;
    if (d !== last) { last = d; since = performance.now(); } else if (performance.now() - since >= quiet) return;
    await sleep(100);
  }
}

async function measure(name: string, fn: () => Promise<void>) {
  await settle();
  perf().reset();
  const t0 = performance.now();
  let error: string | undefined;
  try { await fn(); } catch (e) { error = String(e); }
  await settle(500);
  const t1 = performance.now();
  const f = frames.filter((t) => t >= t0 && t <= t1);
  const gaps = f.slice(1).map((t, i) => t - f[i]);
  const p = perf();
  return [name, {
    ms: Math.round(t1 - t0), frames: f.length, maxFrame: Math.round(Math.max(0, ...gaps)),
    slowFrames: gaps.filter((g) => g > 50).length, jank: gaps.filter((g) => g > 33.4).length, longTasks: 0, maxLong: 0,
    draws: p.draws, drawMs: Math.round(p.drawMs), resets: p.resets, mounts: p.mounts, renders: p.renders, error, ended: where(),
  }] as const;
}

/** Where the run ended up, so a scenario that silently did nothing shows. */
const where = () => `${$(".post-head .count")?.textContent ?? "?"} · ${$('section[aria-label="Zine"] .pager')?.textContent ?? "?"}`;
const need = <T extends Element>(el: T | null | undefined, what: string): T => { if (!el) throw new Error(`selftest: ${what} not found`); return el; };

function center(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
}
const ptr = (type: string, el: Element, x: number, y: number, extra: PointerEventInit = {}) =>
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, ...extra }));
async function drag(el: Element, from: { x: number; y: number }, dx: number, dy: number, steps: number) {
  ptr("pointerdown", el, from.x, from.y);
  for (let s = 1; s <= steps; s++) {
    ptr("pointermove", el, from.x + (dx * s) / steps, from.y + (dy * s) / steps);
    await sleep(16);
  }
  ptr("pointerup", el, from.x + dx, from.y + dy);
}
const wheel = (el: Element, x: number, y: number, init: WheelEventInit) =>
  el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaMode: 0, ...init }));

export async function run() {
  requestAnimationFrame(loop);
  const errors: string[] = [];
  window.addEventListener("error", (e) => errors.push(String(e.message)));
  try {
    (await waitFor(() => byText("button", /^New issue$/))).click();
    await waitFor(() => byText("button", /^Add photos$/));
    const names = (await (await fetch("/__perf/photos")).json()) as string[];
    const dt = new DataTransfer();
    for (const n of names) dt.items.add(new File([await (await fetch(`/__perf/photo/${n}`)).blob()], n, { type: "image/jpeg" }));
    for (const t of ["dragenter", "dragover", "drop"]) window.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
    await waitFor(() => byText(".toast", /Added 9 photos/));
    await settle(1000);

    // look panels up every time: opening an issue re-mounts them
    const zine = () => need($('section[aria-label="Zine"]'), "Zine panel");
    const media = () => need($('section[aria-label="Feed"] .post-media'), "post");
    const results = [];

    results.push(await measure("open issue", async () => {
      (await waitFor(() => byText("a", /^Collection$/))).click();
      (await waitFor(() => byText("button", /^Open issue$/))).click();
      await waitFor(() => $(".post-media canvas"));
    }));
    results.push(await measure("carousel drag ×3", async () => {
      for (let i = 0; i < 3; i++) {
        const c = center(media());
        await drag(media(), { x: c.x + c.w * 0.3, y: c.y }, -c.w * 0.6, 0, 12);
        await sleep(600);
      }
    }));
    results.push(await measure("wheel swipe", async () => {
      const c = center(media());
      for (let s = 0; s < 15; s++) { wheel(media(), c.x, c.y, { deltaX: 30 }); await sleep(16); }
      await sleep(600);
    }));
    results.push(await measure("next slide ×4", async () => {
      for (let i = 0; i < 4; i++) { need($<HTMLButtonElement>(".swipe.r", media()), "next-slide button").click(); await sleep(450); }
    }));

    $(".panel-head h2", zine())?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    while (!/Front cover/.test($(".pager", zine())?.textContent ?? "")) { byLabel(zine(), "Previous")?.click(); await sleep(700); }

    results.push(await measure("page turn forward ×4", async () => {
      for (let i = 0; i < 4; i++) { need(byLabel(zine(), "Next"), "Next").click(); await sleep(700); }
    }));
    results.push(await measure("page turn back ×4", async () => {
      for (let i = 0; i < 4; i++) { need(byLabel(zine(), "Previous"), "Previous").click(); await sleep(700); }
    }));
    results.push(await measure("drag a text box", async () => {
      const box = await waitFor(() => $(".layer-box", zine()));
      await drag(box, center(box), 80, -40, 20);
    }));
    results.push(await measure("ctrl+wheel zoom", async () => {
      const vp = $(".viewport", zine())!;
      const c = center(vp);
      for (let s = 0; s < 10; s++) { wheel(vp, c.x, c.y, { deltaY: -100, ctrlKey: true }); await sleep(30); }
      for (let s = 0; s < 10; s++) { wheel(vp, c.x, c.y, { deltaY: 100, ctrlKey: true }); await sleep(30); }
    }));

    await post({ ua: navigator.userAgent, dpr: devicePixelRatio, viewport: { width: innerWidth, height: innerHeight }, errors, results: Object.fromEntries(results) });
  } catch (e) {
    await post({ ua: navigator.userAgent, errors: [...errors, String(e)], results: {} });
  }
}

const post = (body: unknown) => fetch("/__perf/result", { method: "POST", body: JSON.stringify(body) });
