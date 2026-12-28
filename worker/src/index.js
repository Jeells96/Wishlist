// Wishlist Worker: serves the site, a per-invite web app manifest, and the
// push-notification API. Wishlist data itself stays in Firestore; this only
// stores who wants notifications about which lists.
//
// KV layout
//   sub:<deviceId>                 push subscription JSON for that device
//   log:<deviceId>                 that person's notification log (newest first)
//   f:<profileId>:<deviceId>       "device follows list"   metadata {m: 0|1 muted}
//   g:<deviceId>:<profileId>       same fact, indexed by device for the settings page

import { sendPush } from "./webpush.js";
import { runReminders, loadProfiles } from "./reminders.js";
import ASSETS from "./assets.gen.js"; // ./public, bundled by scripts/build-assets.mjs

const decoded = new Map();
function serveStatic(pathname) {
  const key = pathname === "/" ? "/index.html" : pathname;
  const file = ASSETS[key];
  if (!file) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  let bytes = decoded.get(key);
  if (!bytes) {
    const bin = atob(file.b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    decoded.set(key, bytes);
  }
  // Code and pages always revalidate so updates reach people; icons can be cached.
  const cache = key.startsWith("/icons/") ? "public, max-age=604800" : "no-cache";
  return new Response(bytes, { headers: { "Content-Type": file.type, "Cache-Control": cache } });
}

const DEVICE_RE = /^u_[a-z0-9]{4,48}$/;
const PROFILE_RE = /^p_[a-z0-9]{2,48}$/;
const MAX_EXCLUDE = 20;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
});
const bad = (msg, status = 400) => json({ error: msg }, status);
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

// ---------------------------------------------------------------------------
// Manifest — start_url carries the invite so it survives "Add to Home Screen"
// (on iPhone a link never opens an installed web app; the app always launches
// from the start_url recorded when it was added).
// ---------------------------------------------------------------------------
function manifest(invite) {
  const start = invite ? `/?invite=${invite}&source=pwa` : "/?source=pwa";
  return {
    id: "/",
    name: "Wishlist",
    short_name: "Wishlist",
    description: "Share wishlists and quietly coordinate gifts.",
    start_url: start,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f5fb",
    theme_color: "#6d5efc",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]
  };
}

// ---------------------------------------------------------------------------
// Follows
// ---------------------------------------------------------------------------
async function getFollow(env, deviceId, profileId) {
  const { metadata } = await env.KV.getWithMetadata(`g:${deviceId}:${profileId}`);
  return metadata ? { following: true, muted: !!metadata.m } : { following: false, muted: false };
}

async function setFollow(env, deviceId, profileId, muted) {
  const meta = { metadata: { m: muted ? 1 : 0 } };
  await Promise.all([
    env.KV.put(`f:${profileId}:${deviceId}`, "1", meta),
    env.KV.put(`g:${deviceId}:${profileId}`, "1", meta)
  ]);
}

async function listAll(env, prefix) {
  const keys = [];
  let cursor;
  do {
    const page = await env.KV.list({ prefix, cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return keys;
}

// ---------------------------------------------------------------------------
// Push fan-out
// ---------------------------------------------------------------------------
function vapidFrom(env) {
  return { publicKey: env.VAPID_PUBLIC_KEY, privateJwk: env.VAPID_PRIVATE_JWK, subject: env.VAPID_SUBJECT };
}

async function pushToDevice(env, deviceId, payload) {
  const raw = await env.KV.get(`sub:${deviceId}`);
  if (!raw) return "no-subscription";
  let status;
  try { status = await sendPush(JSON.parse(raw), payload, vapidFrom(env)); }
  catch (e) { console.log("push error", deviceId, e && e.message); return "error"; }
  if (status === 404 || status === 410) { await env.KV.delete(`sub:${deviceId}`); return "expired"; }
  return status >= 200 && status < 300 ? "sent" : `status-${status}`;
}

// ---------------------------------------------------------------------------
// Personal notification log + app badge count
// ---------------------------------------------------------------------------
const LOG_MAX = 100;
async function readLog(env, deviceId) {
  try { const v = JSON.parse((await env.KV.get(`log:${deviceId}`)) || "[]"); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
const unreadOf = (log) => log.reduce((n, e) => n + (e.read ? 0 : 1), 0);

// Record the notification in the person's log, then push it along with their
// new unread count, which the phone shows as the app icon badge.
async function deliver(env, deviceId, msg) {
  const log = await readLog(env, deviceId);
  const entry = {
    id: crypto.randomUUID().replace(/-/g, "").slice(0, 16),
    title: msg.title, body: msg.body || "", url: msg.url || "/", ts: Date.now(), read: false
  };
  log.unshift(entry);
  if (log.length > LOG_MAX) log.length = LOG_MAX;
  await env.KV.put(`log:${deviceId}`, JSON.stringify(log));
  return pushToDevice(env, deviceId, { ...msg, id: entry.id, badge: unreadOf(log), d: deviceId });
}

async function fanOut(env, profileId, exclude, payload) {
  const followers = await listAll(env, `f:${profileId}:`);
  const skip = new Set(exclude);
  const targets = followers
    .filter((k) => !(k.metadata && k.metadata.m))
    .map((k) => k.name.slice(`f:${profileId}:`.length))
    .filter((d) => DEVICE_RE.test(d) && !skip.has(d));
  const results = await Promise.all(targets.map((d) => deliver(env, d, payload)));
  return targets.map((d, i) => [d, results[i]]);
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function handleApi(request, env, ctx, url) {
  const path = url.pathname.slice(4); // strip "/api"

  if (path === "/config" && request.method === "GET") {
    return json({ vapidPublicKey: env.VAPID_PUBLIC_KEY });
  }

  if (path === "/subscribe" && request.method === "POST") {
    const b = await readJson(request);
    const sub = b && b.subscription;
    if (!b || !DEVICE_RE.test(b.deviceId || "")) return bad("bad deviceId");
    const okEndpoint = (u) => typeof u === "string" && (u.startsWith("https://")
      || (env.ALLOW_LOCAL_PUSH === "1" && u.startsWith("http://127.0.0.1:"))); // local tests only
    if (!sub || !okEndpoint(sub.endpoint)
        || !sub.keys || typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") {
      return bad("bad subscription");
    }
    const record = JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    // Only write when something changed: KV writes are the scarce resource.
    if ((await env.KV.get(`sub:${b.deviceId}`)) !== record) await env.KV.put(`sub:${b.deviceId}`, record);
    return json({ ok: true });
  }

  if (path === "/follow" && request.method === "POST") {
    // Auto-enroll when someone opens a list. Never overrides an existing
    // choice, so muting someone sticks even if you visit their list again.
    const b = await readJson(request);
    if (!b || !DEVICE_RE.test(b.deviceId || "") || !PROFILE_RE.test(b.profileId || "")) return bad("bad ids");
    const cur = await getFollow(env, b.deviceId, b.profileId);
    if (!cur.following) await setFollow(env, b.deviceId, b.profileId, false);
    return json(cur.following ? cur : { following: true, muted: false });
  }

  if (path === "/mute" && request.method === "POST") {
    const b = await readJson(request);
    if (!b || !DEVICE_RE.test(b.deviceId || "") || !PROFILE_RE.test(b.profileId || "")) return bad("bad ids");
    await setFollow(env, b.deviceId, b.profileId, !!b.muted);
    return json({ following: true, muted: !!b.muted });
  }

  if (path === "/follow-status" && request.method === "GET") {
    const d = url.searchParams.get("deviceId") || "", p = url.searchParams.get("profileId") || "";
    if (!DEVICE_RE.test(d) || !PROFILE_RE.test(p)) return bad("bad ids");
    return json(await getFollow(env, d, p));
  }

  if (path === "/follows" && request.method === "GET") {
    const d = url.searchParams.get("deviceId") || "";
    if (!DEVICE_RE.test(d)) return bad("bad deviceId");
    const keys = await listAll(env, `g:${d}:`);
    return json({
      follows: keys.map((k) => ({ profileId: k.name.slice(`g:${d}:`.length), muted: !!(k.metadata && k.metadata.m) }))
    });
  }

  if (path === "/notify" && request.method === "POST") {
    const b = await readJson(request);
    if (!b || !PROFILE_RE.test(b.profileId || "")) return bad("bad profileId");
    const title = clip(b.title, 80), body = clip(b.body, 180);
    if (!title) return bad("missing title");
    const target = typeof b.url === "string" && b.url.startsWith("/") && !b.url.startsWith("//") ? b.url.slice(0, 200) : "/";
    const exclude = (Array.isArray(b.exclude) ? b.exclude : []).filter((d) => DEVICE_RE.test(d)).slice(0, MAX_EXCLUDE);
    const payload = { title, body, url: target, tag: `list-${b.profileId}` };
    // Respond immediately; deliver in the background.
    ctx.waitUntil(fanOut(env, b.profileId, exclude, payload).then((r) => console.log("notify", b.profileId, JSON.stringify(r))));
    return json({ ok: true });
  }

  if (path === "/test" && request.method === "POST") {
    const b = await readJson(request);
    if (!b || !DEVICE_RE.test(b.deviceId || "")) return bad("bad deviceId");
    const result = await deliver(env, b.deviceId, {
      title: "Notifications are working 🎁",
      body: "You'll hear about the lists you follow here.",
      url: "/#/notifications",
      tag: "test"
    });
    return json({ result });
  }

  // A new person finished setting up: tell Jaren (once per person) so he can
  // place them in Family Setup. Checked against Firestore so it can't be spoofed
  // into arbitrary messages.
  if (path === "/joined" && request.method === "POST") {
    const b = await readJson(request);
    if (!b || !PROFILE_RE.test(b.profileId || "")) return bad("bad profileId");
    if (b.profileId === env.ADMIN_PROFILE_ID) return json({ ok: true });
    if (await env.KV.get(`joined:${b.profileId}`)) return json({ ok: true });
    ctx.waitUntil((async () => {
      let profiles = [];
      for (let i = 0; i < 3; i++) { // the new profile may take a moment to be readable
        profiles = await loadProfiles(env);
        if (profiles.some((p) => p.id === b.profileId)) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      const who = profiles.find((p) => p.id === b.profileId);
      const admin = profiles.find((p) => p.id === env.ADMIN_PROFILE_ID);
      if (!who || who.managed || !who.name || !admin || !admin.selfDevice) return;
      if (who.selfDevice && who.selfDevice === admin.selfDevice) return;
      if (await env.KV.get(`joined:${b.profileId}`)) return;
      await env.KV.put(`joined:${b.profileId}`, "1");
      await deliver(env, admin.selfDevice, {
        title: `👋 ${who.name} just joined Wishlist`,
        body: "Tap to add them in Family Setup (mom, dad, kid or spouse).",
        url: "/#/family", tag: `joined-${b.profileId}`
      });
    })().catch((e) => console.log("joined failed", e && e.message)));
    return json({ ok: true });
  }

  // The app pings this when opened; the reminder check runs at most once a
  // day (stand-in for a cron schedule, which this account has no room for).
  if (path === "/tick" && request.method === "POST") {
    const day = new Date().toISOString().slice(0, 10);
    if (await env.KV.get(`tick:${day}`)) return json({ ran: false });
    await env.KV.put(`tick:${day}`, "1", { expirationTtl: 3 * 86400 });
    ctx.waitUntil(runReminders(env, new Date(), { listAll, getFollow, deliver })
      .then((sent) => console.log("reminders", JSON.stringify(sent)))
      .catch((e) => console.log("reminders failed", e && e.stack)));
    return json({ ran: true });
  }

  // Local testing only: run the daily reminders as if today were b.today.
  if (path === "/__reminders" && request.method === "POST" && env.ALLOW_LOCAL_PUSH === "1") {
    const b = await readJson(request);
    const sent = await runReminders(env, new Date(b.today + "T15:00:00Z"), { listAll, getFollow, deliver });
    return json({ sent });
  }

  if (path === "/log" && request.method === "GET") {
    const d = url.searchParams.get("deviceId") || "";
    if (!DEVICE_RE.test(d)) return bad("bad deviceId");
    const log = await readLog(env, d);
    return json({ entries: log, unread: unreadOf(log) });
  }

  if (path === "/read" && request.method === "POST") {
    // ids: mark just those; no ids: mark everything read (clears the badge)
    const b = await readJson(request);
    if (!b || !DEVICE_RE.test(b.deviceId || "")) return bad("bad deviceId");
    const ids = Array.isArray(b.ids) ? new Set(b.ids.map(String).slice(0, LOG_MAX)) : null;
    const log = await readLog(env, b.deviceId);
    let changed = false;
    for (const e of log) {
      if (!e.read && (!ids || ids.has(e.id))) { e.read = true; changed = true; }
    }
    if (changed) await env.KV.put(`log:${b.deviceId}`, JSON.stringify(log));
    return json({ unread: unreadOf(log) });
  }

  if (path === "/clear-log" && request.method === "POST") {
    const b = await readJson(request);
    if (!b || !DEVICE_RE.test(b.deviceId || "")) return bad("bad deviceId");
    await env.KV.delete(`log:${b.deviceId}`);
    return json({ unread: 0 });
  }

  return bad("not found", 404);
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------
export default {
  // Daily cron (see wrangler.toml): birthday / holiday gift reminders.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(env, new Date(event.scheduledTime), { listAll, getFollow, deliver })
      .then((sent) => console.log("reminders", JSON.stringify(sent)))
      .catch((e) => console.log("reminders failed", e && e.stack)));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env, ctx, url); }
      catch (e) { console.log("api error", e && e.stack); return bad("server error", 500); }
    }

    const invite = url.searchParams.get("invite");
    const validInvite = invite && PROFILE_RE.test(invite) ? invite : null;

    if (url.pathname === "/manifest.webmanifest") {
      return new Response(JSON.stringify(manifest(validInvite)), {
        headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" }
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const res = serveStatic(url.pathname);

    // Point the page at the invite-specific manifest before any JS runs, so
    // "Add to Home Screen" records the invite in the app's start URL.
    if (validInvite && (url.pathname === "/" || url.pathname === "/index.html")
        && (res.headers.get("Content-Type") || "").includes("text/html")) {
      return new HTMLRewriter()
        .on('link[rel="manifest"]', {
          element(el) { el.setAttribute("href", `/manifest.webmanifest?invite=${validInvite}`); }
        })
        .transform(res);
    }

    return res;
  }
};
