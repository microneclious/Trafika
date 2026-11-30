#!/usr/bin/env node
// Measures the perf bundle in WebKitGTK, the engine the Linux app (Tauri) runs on.
// Playwright can't drive WebKitGTK, so this serves dist-perf/, opens it in WebKitGTK's MiniBrowser with
// `?selftest` (src/perf/selftest.ts runs the scenarios in the page) and collects the result.
//
//   npm run build:perf && node scripts/perf/webkitgtk.mjs
//
// Opens a MiniBrowser window for about a minute. Needs webkit2gtk-4.1 (Fedora: webkit2gtk4.1).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { report } from "./table.mjs";

const ROOT = resolve("dist-perf");
const PHOTOS = resolve("docs/demo-photos");
const OUT = resolve("perf-results");
const PORT = 4319;
const MINIBROWSER = ["/usr/lib/webkit2gtk-4.1/MiniBrowser", "/usr/libexec/webkit2gtk-4.1/MiniBrowser", "/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser"].find(existsSync);
if (!MINIBROWSER) throw new Error("WebKitGTK MiniBrowser not found (install webkit2gtk-4.1)");
if (!existsSync(join(ROOT, "index.html"))) throw new Error("dist-perf/ missing: run npm run build:perf");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain" };
const photos = readdirSync(PHOTOS).filter((f) => f.endsWith(".jpg")).sort();

let done;
const result = new Promise((r) => (done = r));
const server = createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/__perf/photos") return res.end(JSON.stringify(photos));
  if (url.pathname.startsWith("/__perf/photo/")) {
    const name = decodeURIComponent(url.pathname.slice(14));
    if (!photos.includes(name)) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": "image/jpeg" }).end(readFileSync(join(PHOTOS, name)));
  }
  if (url.pathname === "/__perf/result" && req.method === "POST") {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => { res.end("ok"); done(JSON.parse(body)); });
    return;
  }
  const file = normalize(join(ROOT, url.pathname === "/" ? "index.html" : url.pathname));
  if (!file.startsWith(ROOT) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const version = await new Promise((r) => {
  const p = spawn(MINIBROWSER, ["--version"]);
  let s = "";
  p.stdout.on("data", (d) => (s += d));
  p.on("exit", () => r(s.trim().replace(/^WebKitGTK\s*/i, "")));
});
console.log(`WebKitGTK ${version}: running the selftest in MiniBrowser (a window opens for about a minute)…`);
const browser = spawn(MINIBROWSER, ["--private", `http://localhost:${PORT}/?selftest`], { stdio: "ignore" });
const timeout = setTimeout(() => done({ errors: ["timed out after 5 minutes"], results: {} }), 5 * 60_000);
const r = await result;
clearTimeout(timeout);
browser.kill();
server.close();

if (r.errors?.length) console.log("page errors:", r.errors);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "webkitgtk.json"), JSON.stringify({ browser: "webkitgtk", version, throttle: 1, dpr: r.dpr, viewport: r.viewport, ua: r.ua, errors: r.errors, results: r.results }, null, 2));
for (const [n, x] of Object.entries(r.results)) console.log(`  ${n.padEnd(22)} max frame ${String(x.maxFrame).padStart(4)} ms · >50 ms ${String(x.slowFrames).padStart(3)} · draws ${x.draws} · mounts ${x.mounts} · ended ${x.ended}${x.error ? ` · ERROR ${x.error}` : ""}`);
console.log("\n" + report());
process.exit(0);
