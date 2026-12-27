// Setup gates: Wishlist only runs as an installed app with notifications on.
//   1. Not installed      -> step-by-step install guide for this exact phone/browser
//   2. Notifications off  -> ask (or explain how to re-enable)
// Also: the push subscription and the small notification API client.

export const VAPID_PUBLIC_KEY = "BL0Gs6Djzf9vQeaD3zEvEnaef8lkakkELz1HulO9O8hH63XO4nOY_2QkVV54IQS5L0TG9Wmt9RZ-H5LQJzV0A1k";

let DEVICE_ID = null;
export function initPwa({ deviceId }) { DEVICE_ID = deviceId; }

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------
export async function api(path, body) {
  const res = await fetch("/api" + path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`api ${path} ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Environment detection
// ---------------------------------------------------------------------------
export function isStandalone() {
  const mm = (q) => window.matchMedia && window.matchMedia(q).matches;
  return mm("(display-mode: standalone)") || mm("(display-mode: fullscreen)")
    || mm("(display-mode: minimal-ui)") || mm("(display-mode: window-controls-overlay)")
    || window.navigator.standalone === true;
}

export function detectPlatform(ua = navigator.userAgent || "") {
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const ios = /iPhone|iPad|iPod/.test(ua) || iPadOS;
  const android = /Android/.test(ua);
  const inApp = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\/|Snapchat|musical_ly|TikTok|BytedanceWebview|Twitter|LinkedInApp|Pinterest|GSA\/|; wv\)/.test(ua);

  let browser = "other";
  if (ios) {
    if (/CriOS/.test(ua)) browser = "chrome";
    else if (/FxiOS/.test(ua)) browser = "firefox";
    else if (/EdgiOS/.test(ua)) browser = "edge";
    else if (/OPiOS|OPT\//.test(ua)) browser = "opera";
    else if (/DuckDuckGo/.test(ua)) browser = "duckduckgo";
    else if (/Safari\//.test(ua) && /Version\//.test(ua)) browser = "safari";
  } else {
    if (/SamsungBrowser/.test(ua)) browser = "samsung";
    else if (/EdgA\/|Edg\//.test(ua)) browser = "edge";
    else if (/OPR\/|Opera/.test(ua)) browser = "opera";
    else if (/Firefox\//.test(ua)) browser = "firefox";
    else if (/DuckDuckGo/.test(ua)) browser = "duckduckgo";
    else if (/Chrome\//.test(ua)) browser = navigator.brave ? "brave" : "chrome";
    else if (/Safari\//.test(ua)) browser = "safari";
  }

  let iosVersion = null;
  if (ios) {
    const m = /iPhone|iPad|iPod/.test(ua) && ua.match(/OS (\d+)[_.](\d+)/);
    const v = ua.match(/Version\/(\d+)\.(\d+)/);
    if (m) iosVersion = [+m[1], +m[2]];
    else if (v) iosVersion = [+v[1], +v[2]];
  }
  const os = ios ? "ios" : android ? "android" : /CrOS/.test(ua) ? "chromeos"
    : /Mac OS X/.test(ua) ? "mac" : /Windows/.test(ua) ? "windows" : /Linux/.test(ua) ? "linux" : "other";
  const device = /iPad/.test(ua) || iPadOS ? "iPad" : ios ? "iPhone" : "phone";
  return { os, ios, android, mobile: ios || android, browser, inApp, iosVersion, device };
}

const iosTooOld = (p) => p.ios && p.iosVersion && (p.iosVersion[0] < 16 || (p.iosVersion[0] === 16 && p.iosVersion[1] < 4));

// ---------------------------------------------------------------------------
// Little pictures of the buttons people need to find
// ---------------------------------------------------------------------------
const svg = (body, vb = "0 0 24 24") =>
  `<svg viewBox="${vb}" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = {
  share: svg('<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8"/>'),
  plusSquare: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>'),
  dots: svg('<circle cx="12" cy="5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="19" r="1.3" fill="currentColor"/>'),
  more: svg('<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  install: svg('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 8v6M9 11l3 3 3-3"/><path d="M8 21h8"/>'),
  bell: svg('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>')
};
const key = (icon, label) => `<span class="kbd">${icon || ""}${label ? `<b>${label}</b>` : ""}</span>`;

// ---------------------------------------------------------------------------
// Install guide — one set of steps per platform/browser
// ---------------------------------------------------------------------------
function installGuide(p) {
  const openInSafari = {
    title: "Open this page in Safari",
    steps: [
      `Tap <b>Copy link</b> below.`,
      `Open <b>Safari</b> (the blue compass app), tap the address bar, and paste.`,
      `Then follow the steps Safari shows you here.`
    ],
    copy: true
  };
  const openInChrome = {
    title: "Open this page in Chrome",
    steps: [
      `Tap ${key(ICON.dots)} or the menu, then <b>Open in Chrome</b> (or <b>Open in browser</b>).`,
      `No such option? Tap <b>Copy link</b> below, open <b>Chrome</b>, and paste it into the address bar.`,
      `Then follow the steps shown here.`
    ],
    copy: true
  };

  if (p.ios) {
    if (iosTooOld(p)) {
      return {
        title: "Update your " + p.device + " first",
        intro: `Wishlist needs <b>iOS 16.4 or newer</b> to send notifications. Yours is iOS ${p.iosVersion.join(".")}.`,
        steps: [
          `Open the ${key(ICON.settings, "Settings")} app.`,
          `Tap <b>General</b> → <b>Software Update</b> and install the update.`,
          `Come back to this link afterwards.`
        ],
        copy: true
      };
    }
    if (p.inApp) {
      return {
        title: "Open this in Safari",
        intro: "You're viewing this inside another app (like Instagram, Facebook or Gmail), which can't install apps.",
        steps: [
          `Tap ${key(ICON.more)} or the menu button, then <b>Open in Safari</b> (or <b>Open in browser</b>).`,
          `Or tap <b>Copy link</b> below and paste it into Safari.`,
          `Then follow the steps shown there.`
        ],
        copy: true
      };
    }
    const finish = `Find the <b>Wishlist</b> icon on your Home Screen and open it from there.`;
    if (p.browser === "safari") {
      return {
        title: `Add Wishlist to your Home Screen`,
        steps: [
          `Tap the Share button ${key(ICON.share)} — at the bottom of the screen${p.device === "iPad" ? " (top right on iPad)" : ""}. Don't see it? Tap ${key(ICON.more)} first, then <b>Share</b>.`,
          `Scroll down and tap ${key(ICON.plusSquare, "Add to Home Screen")}. Not listed? Tap <b>Edit Actions</b> at the bottom and add it.`,
          `If there's an <b>Open as Web App</b> switch, leave it on. Tap <b>Add</b>.`,
          finish
        ],
        note: "Already added it? Close Safari and open Wishlist from your Home Screen instead."
      };
    }
    if (p.browser === "chrome") {
      return {
        title: `Add Wishlist to your Home Screen`,
        steps: [
          `Tap the Share button ${key(ICON.share)} in the address bar at the top. (Or tap ${key(ICON.more)} → <b>Share</b>.)`,
          `Tap ${key(ICON.plusSquare, "Add to Home Screen")} — scroll down or tap <b>More</b> if it's not showing.`,
          `Tap <b>Add</b>.`,
          finish
        ],
        fallback: "Can't find it? Copy the link and open it in Safari instead.",
        copy: true
      };
    }
    if (p.browser === "firefox") {
      return {
        title: `Add Wishlist to your Home Screen`,
        steps: [
          `Tap the menu ${key(ICON.menu)} at the bottom right.`,
          `Tap ${key(ICON.share, "Share")}, then ${key(ICON.plusSquare, "Add to Home Screen")}.`,
          `Tap <b>Add</b>.`,
          finish
        ],
        fallback: "Can't find it? Copy the link and open it in Safari instead.",
        copy: true
      };
    }
    if (p.browser === "edge") {
      return {
        title: `Add Wishlist to your Home Screen`,
        steps: [
          `Tap ${key(ICON.more)} at the bottom of the screen.`,
          `Tap ${key(ICON.share, "Share")}, then ${key(ICON.plusSquare, "Add to Home Screen")}.`,
          `Tap <b>Add</b>.`,
          finish
        ],
        fallback: "Can't find it? Copy the link and open it in Safari instead.",
        copy: true
      };
    }
    return openInSafari;
  }

  if (p.android) {
    if (p.inApp) return { ...openInChrome, intro: "You're viewing this inside another app, which can't install apps." };
    const finish = `Open <b>Wishlist</b> from your home screen or app drawer.`;
    const guides = {
      chrome: [`Tap ${key(ICON.dots)} at the top right.`, `Tap ${key(ICON.install, "Install app")} or <b>Add to Home screen</b>.`, `Tap <b>Install</b>.`, finish],
      brave: [`Tap ${key(ICON.dots)} at the bottom or top right.`, `Tap <b>Install app</b> or <b>Add to Home screen</b>.`, `Tap <b>Install</b>.`, finish],
      samsung: [`Tap the menu ${key(ICON.menu)} at the bottom right.`, `Tap <b>Add page to</b> → <b>Home screen</b>. (You may also see an install icon ${key(ICON.install)} in the address bar.)`, `Tap <b>Add</b>.`, finish],
      firefox: [`Tap ${key(ICON.dots)}.`, `Tap <b>Add app to Home screen</b> (or <b>Install</b>).`, `Tap <b>Add</b>.`, finish],
      edge: [`Tap ${key(ICON.more)} at the bottom.`, `Tap <b>Add to phone</b> (or <b>Install app</b>).`, `Tap <b>Install</b>.`, finish],
      opera: [`Tap ${key(ICON.dots)} (or the Opera menu).`, `Tap <b>Add to Home screen</b>.`, `Tap <b>Add</b>.`, finish]
    };
    if (guides[p.browser]) {
      return {
        title: "Install Wishlist on your phone",
        steps: guides[p.browser],
        note: "Already installed? Open Wishlist from your home screen instead."
      };
    }
    return openInChrome;
  }

  // Computers
  const phoneTip = "It's built for phones — you can also just open this link on your phone.";
  if (["chrome", "brave", "opera"].includes(p.browser)) {
    return {
      title: "Install Wishlist",
      steps: [
        `Click the install icon ${key(ICON.install)} at the right end of the address bar.`,
        `Or open ${key(ICON.dots)} → <b>Cast, save and share</b> → <b>Install page as app</b>.`,
        `Click <b>Install</b>, then use the Wishlist window that opens.`
      ],
      note: phoneTip
    };
  }
  if (p.browser === "edge") {
    return {
      title: "Install Wishlist",
      steps: [
        `Click the install icon ${key(ICON.install)} in the address bar,`,
        `or open ${key(ICON.more)} → <b>Apps</b> → <b>Install this site as an app</b>.`,
        `Click <b>Install</b>, then use the Wishlist window that opens.`
      ],
      note: phoneTip
    };
  }
  if (p.browser === "safari" && p.os === "mac") {
    return {
      title: "Add Wishlist to your Dock",
      steps: [
        `In the menu bar, choose <b>File</b> → <b>Add to Dock…</b> (needs macOS Sonoma or newer).`,
        `Click <b>Add</b>.`,
        `Open Wishlist from your Dock.`
      ],
      note: phoneTip
    };
  }
  return {
    title: "This browser can't install apps",
    steps: [
      `Open this link in <b>Chrome</b>, <b>Edge</b> or <b>Safari</b> instead — <b>Copy link</b> below.`,
      `Or, easiest: open it on your phone.`
    ],
    copy: true
  };
}

// ---------------------------------------------------------------------------
// Gate rendering
// ---------------------------------------------------------------------------
const $ = (s) => document.querySelector(s);
function showSetup(html) {
  $("#setupCard").innerHTML = html;
  $("#setupGate").classList.remove("hidden");
  $("#nameGate").classList.add("hidden");
  $("#app").classList.add("hidden");
}
function hideSetup() { $("#setupGate").classList.add("hidden"); }

function wireCopy() {
  const btn = $("#setupCopy");
  if (!btn) return;
  btn.onclick = async () => {
    const url = location.href;
    try { await navigator.clipboard.writeText(url); btn.textContent = "Link copied ✓"; }
    catch { window.prompt("Copy this link:", url); }
  };
}

let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (!$("#setupGate").classList.contains("hidden") && !isStandalone()) renderInstallGate();
});
window.addEventListener("appinstalled", () => {
  deferredPrompt = null;
  if (!isStandalone()) renderInstalled();
});

function renderInstalled() {
  showSetup(`
    <div class="gate-logo"><img src="/icons/icon-192.png" alt="" width="64" height="64"></div>
    <h1>Installed ✓</h1>
    <p class="muted">Open <b>Wishlist</b> from your home screen or app list to get started. You can close this page.</p>`);
}

export function renderInstallGate() {
  const p = detectPlatform();
  const g = installGuide(p);
  const canPrompt = !!deferredPrompt && !p.ios;
  const steps = g.steps.map((s, i) => `<li><span class="step-n">${i + 1}</span><span>${s}</span></li>`).join("");
  showSetup(`
    <div class="gate-logo"><img src="/icons/icon-192.png" alt="" width="64" height="64"></div>
    <h1>${g.title}</h1>
    <p class="muted setup-intro">${g.intro || "Wishlist works as an app on your home screen, so it can let you know when something changes."}</p>
    ${canPrompt ? `<button id="setupInstall" class="btn btn-primary btn-block">Install Wishlist</button>
      <div class="setup-or"><span>or do it from the menu</span></div>` : ""}
    <ol class="setup-steps">${steps}</ol>
    ${g.fallback ? `<p class="setup-note">${g.fallback}</p>` : ""}
    ${g.copy || g.fallback ? `<button id="setupCopy" class="btn btn-ghost btn-block">Copy link</button>` : ""}
    ${g.note ? `<p class="setup-note">${g.note}</p>` : ""}
    ${p.ios ? `<p class="setup-note">On iPhone, links always open in Safari. Once the app is installed, you'll find everyone under <b>View Other Lists</b>.</p>` : ""}`);
  wireCopy();
  const ib = $("#setupInstall");
  if (ib) ib.onclick = async () => {
    const ev = deferredPrompt;
    if (!ev) return;
    deferredPrompt = null;
    ev.prompt();
    const choice = await ev.userChoice.catch(() => null);
    if (choice && choice.outcome === "accepted") renderInstalled();
    else renderInstallGate();
  };
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
const pushSupported = () => "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;

function b64uToUint8(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

let swReady = null;
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  if (!swReady) {
    const timeout = new Promise((r) => setTimeout(() => r(null), 15000));
    swReady = Promise.race([
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready),
      timeout
    ]).catch((e) => { console.warn("SW registration failed", e); return null; });
  }
  return swReady;
}

export async function ensurePushSubscription() {
  const reg = await registerServiceWorker();
  if (!reg) throw new Error("background service didn't start");
  const appKey = b64uToUint8(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // A subscription made with a different server key can't be used.
    const k = sub.options && sub.options.applicationServerKey;
    const same = k && new Uint8Array(k).every((b, i) => b === appKey[i]) && new Uint8Array(k).length === appKey.length;
    if (!same) { await sub.unsubscribe().catch(() => {}); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
  await api("/subscribe", { deviceId: DEVICE_ID, subscription: sub.toJSON() });
  return sub;
}

function deniedHelp(p) {
  if (p.ios) return [
    `Open the ${key(ICON.settings, "Settings")} app.`,
    `Tap <b>Notifications</b>, then <b>Wishlist</b>.`,
    `Turn on <b>Allow Notifications</b>, then come back here.`
  ];
  if (p.android) return [
    `Press and hold the <b>Wishlist</b> icon on your home screen.`,
    `Tap <b>App info</b> (ⓘ) → <b>Notifications</b>.`,
    `Turn notifications on, then come back here.`
  ];
  if (p.os === "mac" && p.browser === "safari") return [
    `Open <b>System Settings</b> → <b>Notifications</b> → <b>Wishlist</b>.`,
    `Turn on <b>Allow notifications</b>, then come back here.`
  ];
  return [
    `In the Wishlist window, click ${key(ICON.more)} or ${key(ICON.dots)} at the top (or the icon left of the address).`,
    `Open <b>Site settings</b> / <b>App info</b> → <b>Notifications</b> → <b>Allow</b>.`,
    `Come back here and press <b>Check again</b>.`
  ];
}

function renderNotifyGate(state, detail) {
  const p = detectPlatform();
  const stepsHtml = (arr) => `<ol class="setup-steps">${arr.map((s, i) => `<li><span class="step-n">${i + 1}</span><span>${s}</span></li>`).join("")}</ol>`;
  const head = `<div class="gate-logo bell-logo">${ICON.bell}</div>`;
  if (state === "unsupported") {
    const old = iosTooOld(p);
    showSetup(`${head}<h1>${old ? "Update your " + p.device : "Notifications aren't available here"}</h1>
      <p class="muted setup-intro">${old
        ? `Wishlist needs iOS 16.4 or newer to send notifications.`
        : `This browser can't receive notifications. Install Wishlist from <b>Chrome</b>, <b>Edge</b>, <b>Samsung Internet</b> or <b>Safari</b> instead.`}</p>
      ${old ? stepsHtml([`Open ${key(ICON.settings, "Settings")} → <b>General</b> → <b>Software Update</b>.`, `Install it, then open Wishlist again.`]) : ""}`);
    return;
  }
  if (state === "denied") {
    showSetup(`${head}<h1>Notifications are turned off</h1>
      <p class="muted setup-intro">Wishlist needs them to tell you when gifts get claimed or things go on sale. Here's how to switch them back on:</p>
      ${stepsHtml(deniedHelp(p))}
      <button id="notifyRecheck" class="btn btn-primary btn-block">Check again</button>`);
    return;
  }
  if (state === "error") {
    showSetup(`${head}<h1>Couldn't connect notifications</h1>
      <p class="muted setup-intro">Something went wrong setting them up${detail ? ` (${detail})` : ""}. Check your connection and try again.</p>
      <button id="notifyEnable" class="btn btn-primary btn-block">Try again</button>`);
    return;
  }
  showSetup(`${head}<h1>Turn on notifications</h1>
    <p class="muted setup-intro">Wishlist lets you know when:</p>
    <ul class="setup-bullets">
      <li>someone you follow adds to their list or something goes on sale</li>
      <li>a gift you're helping with gets claimed, split, or discussed</li>
    </ul>
    <p class="muted setup-intro">You'll follow a list automatically when you open it — and you can mute anyone in one tap.</p>
    <button id="notifyEnable" class="btn btn-primary btn-block">Turn on notifications</button>`);
}

async function notificationsReady() {
  if (!pushSupported()) return { ok: false, state: "unsupported" };
  if (Notification.permission === "denied") return { ok: false, state: "denied" };
  if (Notification.permission !== "granted") return { ok: false, state: "default" };
  try { await ensurePushSubscription(); return { ok: true }; }
  catch (e) { return { ok: false, state: "error", detail: e && e.message }; }
}

function waitForNotifications() {
  return new Promise((resolve) => {
    const step = async () => {
      const r = await notificationsReady();
      if (r.ok) { document.removeEventListener("visibilitychange", onVis); resolve(); return; }
      renderNotifyGate(r.state, r.detail);
      const en = $("#notifyEnable");
      if (en) en.onclick = async () => {
        en.disabled = true; en.textContent = "Waiting for your answer…";
        // Must be called straight from the tap (iPhone requires it).
        try { await Notification.requestPermission(); } catch {}
        step();
      };
      const rc = $("#notifyRecheck");
      if (rc) rc.onclick = step;
    };
    // Coming back from the Settings app re-checks automatically.
    const onVis = () => { if (document.visibilityState === "visible") step(); };
    document.addEventListener("visibilitychange", onVis);
    step();
  });
}

// Resolves only once the app is installed AND notifications work.
export async function runSetupGates() {
  if (!isStandalone()) {
    renderInstallGate();
    return new Promise(() => {}); // this browser tab is just the installer
  }
  registerServiceWorker(); // start early; only the push subscription waits on it
  await waitForNotifications();
  hideSetup();
}

// ---------------------------------------------------------------------------
// App icon badge (iPhone/iPad home-screen apps on iOS 16.4+, desktop
// Chrome/Edge; Android shows its own dot from the notifications instead).
// ---------------------------------------------------------------------------
export function setIconBadge(n) {
  try {
    if (!("setAppBadge" in navigator)) return;
    if (n > 0) navigator.setAppBadge(n).catch(() => {});
    else navigator.clearAppBadge().catch(() => {});
  } catch {}
}
