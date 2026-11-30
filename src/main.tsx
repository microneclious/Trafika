import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { inTauri } from "./platform";
import { installUiZoom } from "./ui/uiZoom";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

installUiZoom();

// Perf builds only (see scripts/perf): `?selftest` runs the scripted scenarios in this page.
if (import.meta.env.MODE !== "production" && new URLSearchParams(location.search).has("selftest")) {
  void import("./perf/selftest").then((m) => m.run());
}

// Web version: cache the app for offline use. (The desktop app is already local.)
if (!inTauri() && import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("offline cache unavailable", e));
  });
}
