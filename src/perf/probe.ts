/**
 * Counters for the perf harness (scripts/perf). Only reachable behind
 * `import.meta.env.MODE !== "production"` checks, so the published build drops this module entirely.
 * Present in `npm run dev` and in `vite build --mode perf` (minified, production React).
 */
export interface PerfCounters {
  /** canvas draws (renderToCanvas calls from Surface) */
  draws: number;
  /** milliseconds spent inside those draws */
  drawMs: number;
  /** times a canvas backing store was reassigned (width/height set) */
  resets: number;
  /** Surface components mounted (each is a fresh canvas) */
  mounts: number;
  /** Surface function-component renders (React re-render pressure) */
  renders: number;
  reset(): void;
}

declare global {
  interface Window {
    __trafikaPerf?: PerfCounters;
  }
}

export function perf(): PerfCounters {
  if (!window.__trafikaPerf) {
    const c: PerfCounters = {
      draws: 0,
      drawMs: 0,
      resets: 0,
      mounts: 0,
      renders: 0,
      reset() {
        c.draws = c.drawMs = c.resets = c.mounts = c.renders = 0;
      },
    };
    window.__trafikaPerf = c;
  }
  return window.__trafikaPerf;
}
