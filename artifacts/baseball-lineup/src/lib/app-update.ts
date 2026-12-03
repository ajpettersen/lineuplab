// New versions of the app. The service worker downloads a new version in the
// background, but the page that's already open keeps running the old one until
// it's loaded again. So:
//   - just opened and nothing touched yet: load again right away, on the new version;
//   - already in use: never reload under a coach's hands; offer an Update button.
// It also looks for a new version whenever the app comes back to the front, for
// iPads that keep the app open for days.

const GUARD_KEY = "lineupLab.updatedAt";
const CHECK_EVERY_MS = 30 * 60_000;

function offerUpdate() {
  if (window.top !== window || document.getElementById("app-update")) return; // the iPad view's frame: the page around it offers
  const bar = document.createElement("div");
  bar.id = "app-update";
  bar.setAttribute("role", "status");
  bar.style.cssText =
    "position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 8px);z-index:100;display:flex;align-items:center;gap:4px;padding:4px 4px 4px 16px;border-radius:999px;background:#fff;color:#0f172a;font:600 14px system-ui,sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.35);white-space:nowrap";
  const text = document.createElement("span");
  text.textContent = "New version ready";
  const button = (label: string, css: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = `min-height:40px;border-radius:999px;font-weight:700;cursor:pointer;${css}`;
    b.addEventListener("click", onClick);
    return b;
  };
  bar.append(
    text,
    button("Update", "margin-left:8px;padding:0 16px;background:#0f172a;color:#fff", () => window.location.reload()),
    button("Later", "padding:0 12px;color:#475569", () => bar.remove()),
  );
  document.body.append(bar);
}

export function keepAppUpdated() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  let touched = false;
  const touch = () => { touched = true; };
  for (const type of ["pointerdown", "keydown", "input"]) window.addEventListener(type, touch, { capture: true, passive: true });

  // The very first visit also gets a controller; that isn't a new version.
  let hadOne = !!sw.controller;
  sw.addEventListener("controllerchange", () => {
    if (!hadOne) {
      hadOne = true;
      return;
    }
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(GUARD_KEY) ?? "0");
      sessionStorage.setItem(GUARD_KEY, String(Date.now()));
    } catch {
      last = Date.now(); // can't tell, so never reload by itself
    }
    if (touched || Date.now() - last < 60_000) offerUpdate();
    else window.location.reload();
  });

  let checked = Date.now();
  const check = () => {
    if (document.visibilityState !== "visible" || Date.now() - checked < 60_000) return;
    checked = Date.now();
    sw.getRegistration().then((reg) => reg?.update()).catch(() => undefined); // offline: next time
  };
  document.addEventListener("visibilitychange", check);
  setInterval(check, CHECK_EVERY_MS);
}
