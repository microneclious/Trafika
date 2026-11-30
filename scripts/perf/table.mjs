// Prints the results in perf-results/*.json as the Markdown table used in docs/PERFORMANCE.md.
//   node scripts/perf/table.mjs
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const BUDGET_FRAME_MS = 50;
const DIR = resolve("perf-results");
const ORDER = ["chromium", "firefox", "webkitgtk"];

export function report() {
  const all = ORDER.map((b) => join(DIR, `${b}.json`)).filter(existsSync).map((f) => JSON.parse(readFileSync(f, "utf8")));
  if (!all.length) return "No results in perf-results/. Run npm run perf first.";
  const names = Object.keys(all[0].results);
  const label = (b) => `${b.browser}${b.throttle > 1 ? ` ${b.throttle}×` : ""}`;
  const head = ["Scenario", "draws", "mounts", ...all.map((b) => `${label(b)}: worst frame · >50 ms${b.browser === "chromium" ? " · long tasks" : ""}`)];
  const rows = names.map((n) => {
    const first = all[0].results[n];
    return [n, first.draws, first.mounts, ...all.map((b) => {
      const r = b.results[n];
      if (!r) return "–";
      const worst = `${r.maxFrame} ms${r.maxFrame > BUDGET_FRAME_MS ? " ✗" : ""}`;
      return [worst, r.slowFrames, ...(b.browser === "chromium" ? [`${r.longTasks} (max ${r.maxLong} ms)`] : [])].join(" · ");
    })];
  });
  const draws = all.every((b) => names.every((n) => b.results[n]?.draws === all[0].results[n].draws))
    ? "Draws and mounts are the same in every browser."
    : `Draws differ by browser: ${all.map((b) => `${b.browser} ${names.map((n) => b.results[n]?.draws).join("/")}`).join("; ")}.`;
  const env = all.map((b) => `${b.browser} ${b.version ?? ""}: ${b.viewport.width}×${b.viewport.height} @ DPR ${b.dpr}, CPU ${b.throttle > 1 ? `${b.throttle}× slower` : "not throttled"}`).join("; ");
  return [[head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n"), "", draws, env].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(report());
