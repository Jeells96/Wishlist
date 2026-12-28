// Daily gift reminders, about a month ahead of:
//   - each person's birthday       -> people following their list
//   - Christmas                    -> everyone, one message naming the lists they follow
//   - Mother's Day / Father's Day  -> only the kids Jaren assigned to that parent
//                                     (for a kid without a phone, whoever manages their list)
// Reads profiles from Firestore (read-only); delivery goes through the normal
// notification log + push. Each reminder is sent to each device once.

const WINDOW_DAYS = 30; // start reminding this many days before
const DAY = 86400000;

// ---- dates (whole days, UTC) -------------------------------------------------
const utcDay = (y, m, d) => Date.UTC(y, m - 1, d);
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function nthSunday(y, month, n) {
  const first = new Date(utcDay(y, month, 1)).getUTCDay(); // 0 = Sunday
  return utcDay(y, month, 1 + ((7 - first) % 7) + 7 * (n - 1));
}
const EVENTS = {
  christmas: (y) => utcDay(y, 12, 25),
  mothers: (y) => nthSunday(y, 5, 2),   // US: 2nd Sunday of May
  fathers: (y) => nthSunday(y, 6, 3)    // US: 3rd Sunday of June
};
function birthdayOn(y, mmdd) {
  const [m, d] = mmdd.split("-").map(Number);
  return utcDay(y, m, m === 2 && d === 29 && !isLeap(y) ? 28 : d);
}
// Next occurrence on/after today, and how many days away it is.
function upcoming(today, dateForYear) {
  const y = new Date(today).getUTCFullYear();
  let when = dateForYear(y);
  if (when < today) when = dateForYear(y + 1);
  return { when, days: Math.round((when - today) / DAY) };
}
const fmt = (t) => new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const inWindow = (days) => days >= 1 && days <= WINDOW_DAYS;
const howSoon = (days) => days >= 28 ? "in a month" : days === 1 ? "tomorrow" : days <= 7 ? `in ${days} days` : `in ${Math.round(days / 7)} weeks`;
const possessive = (n) => n + (/s$/i.test(n) ? "'" : "'s");
function joinNames(names) {
  if (names.length <= 1) return names[0] || "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

// ---- Firestore (REST, read-only) -------------------------------------------
function fromValue(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromValue(x)]));
  return null;
}
export async function loadProfiles(env) {
  const base = env.FIRESTORE_BASE || "https://firestore.googleapis.com";
  const url = `${base}/v1/projects/${env.FIREBASE_PROJECT}/databases/(default)/documents:runQuery?key=${env.FIREBASE_API_KEY}`;
  const res = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "profiles" }] } })
  });
  if (!res.ok) throw new Error(`firestore ${res.status}`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => {
    const f = r.document.fields || {};
    const p = { id: r.document.name.split("/").pop() };
    for (const k of Object.keys(f)) p[k] = fromValue(f[k]);
    return p;
  });
}

// ---- main -------------------------------------------------------------------
// deps: { listAll, getFollow, deliver } from the worker, so this shares its KV layout.
export async function runReminders(env, now, deps) {
  const today = utcDay(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
  const profiles = (await loadProfiles(env)).filter((p) => p.name);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const sent = [];

  // Unmuted followers of a list, never the list's own person.
  const followerCache = new Map();
  async function followers(p) {
    if (followerCache.has(p.id)) return followerCache.get(p.id);
    const keys = await deps.listAll(env, `f:${p.id}:`);
    const own = new Set([p.selfDevice, p.managed ? null : p.ownerDevice].filter(Boolean));
    const out = keys.filter((k) => !(k.metadata && k.metadata.m))
      .map((k) => k.name.slice(`f:${p.id}:`.length)).filter((d) => !own.has(d));
    followerCache.set(p.id, out);
    return out;
  }
  // Send once per device per occurrence.
  async function once(key, device, msg) {
    const k = `rem:${key}:${device}`;
    if (await env.KV.get(k)) return;
    await env.KV.put(k, "1", { expirationTtl: 400 * 86400 });
    const r = await deps.deliver(env, device, msg);
    sent.push({ key, device, title: msg.title, result: r });
  }

  // Birthdays
  for (const p of profiles) {
    if (!/^\d{2}-\d{2}$/.test(p.birthday || "")) continue;
    const { when, days } = upcoming(today, (y) => birthdayOn(y, p.birthday));
    if (!inWindow(days)) continue;
    for (const d of await followers(p)) {
      await once(`bday:${p.id}:${iso(when)}`, d, {
        title: `🎂 ${possessive(p.name)} birthday is ${howSoon(days)}`,
        body: `It's on ${fmt(when)} — time to pick something from ${possessive(p.name)} list.`,
        url: `/#/list/${p.id}`, tag: `bday-${p.id}`
      });
    }
  }

  // Christmas: one message per device listing who they follow
  {
    const { when, days } = upcoming(today, EVENTS.christmas);
    if (inWindow(days)) {
      const perDevice = new Map();
      for (const p of profiles) {
        for (const d of await followers(p)) {
          if (!perDevice.has(d)) perDevice.set(d, []);
          perDevice.get(d).push(p.name);
        }
      }
      for (const [d, names] of perDevice) {
        await once(`xmas:${iso(when)}`, d, {
          title: `🎄 Christmas is ${howSoon(days)}`,
          body: `Time to pick gifts for ${joinNames(names.sort())}.`,
          url: "/#/others", tag: "xmas"
        });
      }
    }
  }

  // Mother's Day / Father's Day: only the assigned kids
  for (const [role, eventKey, label, emoji] of [["mother", "mothers", "Mother's Day", "💐"], ["father", "fathers", "Father's Day", "👔"]]) {
    const { when, days } = upcoming(today, EVENTS[eventKey]);
    if (!inWindow(days)) continue;
    const perDevice = new Map(); // device -> [parent profiles]
    for (const parent of profiles.filter((p) => p.parentRole === role)) {
      const parentDevices = new Set([parent.selfDevice, parent.ownerDevice].filter(Boolean));
      for (const kidId of Array.isArray(parent.kids) ? parent.kids : []) {
        const kid = byId.get(kidId);
        if (!kid) continue;
        const device = kid.selfDevice || kid.ownerDevice; // a kid without a phone: their list's manager
        if (!device || parentDevices.has(device)) continue;
        if ((await deps.getFollow(env, device, parent.id)).muted) continue;
        if (!perDevice.has(device)) perDevice.set(device, []);
        if (!perDevice.get(device).includes(parent)) perDevice.get(device).push(parent);
      }
    }
    for (const [d, parents] of perDevice) {
      await once(`${eventKey}:${iso(when)}`, d, {
        title: `${emoji} ${label} is ${howSoon(days)}`,
        body: `It's on ${fmt(when)} — time to find something for ${joinNames(parents.map((p) => p.name))}.`,
        url: parents.length === 1 ? `/#/list/${parents[0].id}` : "/#/others", tag: eventKey
      });
    }
  }
  return sent;
}

export const _test = { nthSunday, upcoming, birthdayOn, utcDay };
