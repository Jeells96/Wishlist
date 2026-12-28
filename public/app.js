// ---------------------------------------------------------------------------
// Wishlist — collaborative gift wishlist app
// Firebase (Firestore), no auth. Identity = a device id + a name.
//
// Model:
//   profiles/{profileId}   a list/person. ownerDevice controls it.
//                          selfDevice != null => a real person on that device.
//                          managed == true    => a list you keep for someone
//                                                 else (e.g. a child).
//   items/{itemId}         owner's wishlist items (owner + collaborators see).
//   collabItems/{itemId}   ideas added by collaborators (owner can NOT see).
//   collab/{itemId}        per-item state: bought / split / notes (owner-hidden).
// ---------------------------------------------------------------------------
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore, collection, doc, setDoc, getDoc, getDocs, deleteDoc, updateDoc,
  onSnapshot, query, where, writeBatch, serverTimestamp, arrayUnion, arrayRemove
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { initPwa, runSetupGates, api, setIconBadge } from "./pwa.js?v=11";

const firebaseConfig = {
  apiKey: "AIzaSyDcc9Xmpyp4SXPYIP4RRUq3tydoKN2dW38",
  authDomain: "work-edfd5.firebaseapp.com",
  projectId: "work-edfd5",
  storageBucket: "work-edfd5.firebasestorage.app",
  messagingSenderId: "959829996640",
  appId: "1:959829996640:web:90c40036394c981fdb3f05"
};
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const profilesCol = collection(db, "profiles");
const itemsCol = collection(db, "items");
const ideasCol = collection(db, "collabItems");
const collabCol = collection(db, "collab");

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------
function stored(key, make) {
  let v = localStorage.getItem(key);
  if (!v) { v = make(); localStorage.setItem(key, v); }
  return v;
}
const rid = (p) => p + Math.random().toString(36).slice(2) + Date.now().toString(36);
const ME = stored("wl_device_id", () => rid("u_"));
let myProfileId = localStorage.getItem("wl_profile_id") || null;
let myName = localStorage.getItem("wl_name") || "";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Number(n || 0).toFixed(2);
const todayStr = () => new Date().toLocaleDateString("en-CA");
const avatarColor = (str) => {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = str.charCodeAt(i) + ((h << 5) - h);
  return `hsl(${Math.abs(h) % 360}, 62%, 55%)`;
};
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 2200);
}
// ---------------------------------------------------------------------------
// Modal — a friendlier replacement for window.prompt()
// Resolves with { key: value } or null if cancelled.
// ---------------------------------------------------------------------------
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// "01-28" -> "January 28"
const fmtBirthday = (b) => {
  if (!/^\d{2}-\d{2}$/.test(b || "")) return "";
  const [m, d] = b.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
};
function birthdayPicker(value) {
  const wrap = el("div", "bday-pick");
  const [m0, d0] = /^\d{2}-\d{2}$/.test(value || "") ? value.split("-").map(Number) : [0, 0];
  const month = el("select"); month.setAttribute("aria-label", "Month");
  month.innerHTML = `<option value="">Month</option>` + MONTHS.map((n, i) => `<option value="${i + 1}">${n}</option>`).join("");
  const day = el("select"); day.setAttribute("aria-label", "Day");
  const fillDays = () => {
    const keep = day.value || (d0 ? String(d0) : "");
    const n = month.value ? DAYS_IN[month.value - 1] : 31;
    day.innerHTML = `<option value="">Day</option>` + Array.from({ length: n }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
    if (keep && Number(keep) <= n) day.value = keep;
  };
  if (m0) month.value = String(m0);
  fillDays();
  month.addEventListener("change", fillDays);
  month.required = day.required = true;
  wrap.append(month, day);
  wrap.getValue = () => month.value && day.value ? `${String(month.value).padStart(2, "0")}-${String(day.value).padStart(2, "0")}` : "";
  return wrap;
}

function openModal({ title, hint, fields, submit = "Save", cancel = "Cancel", locked = false }) {
  return new Promise((resolve) => {
    const overlay = $("#modal"), form = $("#modalForm"), box = $("#modalFields");
    $("#modalTitle").textContent = title;
    const hintEl = $("#modalHint");
    hintEl.textContent = hint || "";
    hintEl.classList.toggle("hidden", !hint);
    box.innerHTML = "";
    fields.forEach((f) => {
      const wrap = el("div", "field");
      wrap.appendChild(el("label", null, esc(f.label)));
      if (f.type === "birthday") {
        const pick = birthdayPicker(f.value);
        pick.dataset.key = f.key;
        wrap.appendChild(pick);
        box.appendChild(wrap);
        return;
      }
      const inp = el(f.type === "textarea" ? "textarea" : "input");
      if (f.type === "textarea") inp.rows = 3;
      else inp.type = f.type || "text";
      if (f.type === "number") { inp.min = "0"; inp.step = "0.01"; }
      inp.value = f.value ?? "";
      if (f.placeholder) inp.placeholder = f.placeholder;
      if (f.required) inp.required = true;
      inp.dataset.key = f.key;
      wrap.appendChild(inp);
      box.appendChild(wrap);
    });
    $("#modalSubmit").textContent = submit;
    $("#modalCancel").textContent = cancel;
    $("#modalCancel").classList.toggle("hidden", locked); // locked = must be answered
    overlay.classList.remove("hidden");
    const first = box.querySelector("input, textarea, select");
    if (first) setTimeout(() => { first.focus(); first.select?.(); }, 40);

    const close = (result) => {
      overlay.classList.add("hidden");
      form.onsubmit = null; $("#modalCancel").onclick = null;
      overlay.onclick = null; document.onkeydown = null;
      resolve(result);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const out = {};
      box.querySelectorAll("[data-key]").forEach((i) => { out[i.dataset.key] = i.getValue ? i.getValue() : i.value.trim(); });
      close(out);
    };
    $("#modalCancel").onclick = () => close(null);
    overlay.onclick = (e) => { if (e.target === overlay && !locked) close(null); };
    document.onkeydown = (e) => { if (e.key === "Escape" && !locked) close(null); };
  });
}

// A yes/no confirm that matches the modal styling.
async function confirmModal(title, hint, submit = "Delete") {
  const r = await openModal({ title, hint, fields: [], submit });
  return r !== null;
}

async function safeGetDoc(ref) {
  try { return await getDoc(ref); } catch (e) { snapErr(e); return null; }
}
function fixLink(v) {
  v = (v || "").trim();
  if (v && !/^https?:\/\//i.test(v)) v = "https://" + v;
  return v || null;
}

// Shared snapshot error handler — keeps the app from crashing if Firestore
// rules aren't published yet (shows a one-time hint instead of throwing).
let warnedRules = false;
function snapErr(err) {
  console.warn("Firestore listener error:", err?.message || err);
  if (!warnedRules && String(err?.code || err).includes("permission")) {
    warnedRules = true;
    toast("Can't reach the database — are the Firestore rules published?");
  }
}

const saleExpired = (it) => it.onSale && it.saleDeadline && todayStr() > it.saleDeadline;
const isActiveSale = (it) => !!(it.onSale && !saleExpired(it));

// ---------------------------------------------------------------------------
// Profiles cache (one global listener while the app is open)
// ---------------------------------------------------------------------------
let profilesCache = [];
let profilesUnsub = null;
const profileName = (id) => profilesCache.find((p) => p.id === id)?.name || "someone";

// Item counts per list, so the pickers can show "5 items" at a glance.
let itemCounts = {};
let countsUnsub = null;
const countLabel = (id) => {
  const n = itemCounts[id] || 0;
  return n === 0 ? "No items yet" : n === 1 ? "1 item" : `${n} items`;
};
function startCountsListener() {
  if (countsUnsub) return;
  countsUnsub = onSnapshot(itemsCol, (snap) => {
    itemCounts = {};
    snap.docs.forEach((d) => {
      const p = d.data().profileId;
      if (p) itemCounts[p] = (itemCounts[p] || 0) + 1;
    });
    if (currentView === "mine") renderMyLists();
    if (currentView === "others") renderOthers();
  }, snapErr);
}

function startProfilesListener() {
  if (profilesUnsub) return;
  profilesUnsub = onSnapshot(profilesCol, (snap) => {
    profilesCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    reconcileSelfProfile();
    askMissingBirthdays();
    refreshFamilyUI();
    // keep whatever picker is on screen fresh
    if (currentView === "mine") renderMyLists();
    if (currentView === "others") renderOthers();
  }, snapErr);
}

// ---------------------------------------------------------------------------
// Name gate
// ---------------------------------------------------------------------------
function showGate() {
  $("#nameGate").classList.remove("hidden");
  $("#app").classList.add("hidden");
  $("#nameInput").value = myName || "";
  $("#nameInput").focus();
}
async function ensureSelfProfile() {
  if (!myProfileId) {
    myProfileId = rid("p_");
    localStorage.setItem("wl_profile_id", myProfileId);
  }
  const id = myProfileId;
  setDoc(doc(profilesCol, id),
    { name: myName, ownerDevice: ME, selfDevice: ME, managed: false, updatedAt: serverTimestamp() },
    { merge: true }
  ).then(() => api("/joined", { profileId: id }).catch(() => {})) // lets Jaren know someone new is here
    .catch((e) => console.warn("save profile failed", e));
}

// --- Required birthdays -----------------------------------------------------
// Everyone (and every list someone manages, e.g. kids) needs a birthday so
// people following the list get a reminder a month before.
let birthdayAsking = false;
async function askMissingBirthdays() {
  if (!myName || birthdayAsking) return;
  const mine = findMyProfile();
  if (!mine) return; // still creating / claiming the profile
  const missing = [mine, ...profilesCache.filter((p) => p.managed && p.ownerDevice === ME)]
    .filter((p) => !/^\d{2}-\d{2}$/.test(p.birthday || ""));
  if (!missing.length) return;
  if (!$("#modal").classList.contains("hidden")) { setTimeout(askMissingBirthdays, 1500); return; }
  birthdayAsking = true;
  try {
    for (const p of missing) {
      const self = p.id === mine.id;
      const r = await openModal({
        title: self ? "When's your birthday?" : `When's ${p.name}'s birthday?`,
        hint: self
          ? "People following your list will get a reminder about a month before. Just the month and day."
          : `You manage ${p.name}'s list. People following it will get a reminder about a month before.`,
        fields: [{ key: "bday", label: "Birthday", type: "birthday" }],
        submit: "Save birthday",
        locked: true
      });
      if (r && r.bday) await updateDoc(doc(profilesCol, p.id), { birthday: r.bday }).catch((e) => console.warn(e));
    }
  } finally { birthdayAsking = false; }
}
async function changeBirthday(profileId) {
  const p = profilesCache.find((x) => x.id === profileId);
  if (!p) return;
  const self = p.selfDevice === ME;
  const r = await openModal({
    title: self ? "Your birthday" : `${p.name}'s birthday`,
    fields: [{ key: "bday", label: "Birthday", type: "birthday", value: p.birthday }],
    submit: "Save"
  });
  if (!r || !r.bday) return;
  await updateDoc(doc(profilesCol, profileId), { birthday: r.bday });
  toast("Birthday saved 🎂");
  updateBirthdayButton();
}
function updateBirthdayButton() {
  const p = profilesCache.find((x) => x.id === editProfileId);
  const b = $("#bdayBtn");
  if (!p) { b.classList.add("hidden"); return; }
  b.classList.remove("hidden");
  b.textContent = p.birthday ? `🎂 ${fmtBirthday(p.birthday)} · change` : "🎂 Add birthday";
}

// --- Family setup (Jaren only) --------------------------------------------
// Moms/dads and their kids drive Mother's/Father's Day reminders. Nobody else
// sees this page or these settings.
const ADMIN_PROFILE_ID = "p_7yzd27j6k6xmx0qfjju";
const isAdmin = () => findMyProfile()?.id === ADMIN_PROFILE_ID;
function refreshFamilyUI() {
  $("#familyCard").classList.toggle("hidden", !isAdmin());
  if (currentView === "family") renderFamily();
}
function openFamily() {
  if (!isAdmin()) { nav("#/"); return; }
  showView("familyView", "family");
  renderFamily();
}
function renderFamily() {
  const box = $("#familyList");
  if (box.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return; // don't yank a picker mid-choice
  box.innerHTML = "";
  const people = [...profilesCache].filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name));
  people.forEach((p) => {
    const card = el("div", "family-item");
    const head = el("div", "family-head");
    const av = el("div", "avatar", esc(p.name[0].toUpperCase()));
    av.style.background = avatarColor(p.id);
    head.appendChild(av);
    const meta = el("div", "user-meta");
    meta.appendChild(el("div", "user-name", esc(p.name) + (p.managed ? ` <span class="muted" style="font-weight:500;font-size:13px">(no phone)</span>` : "")));
    meta.appendChild(el("div", "user-count", p.birthday ? `🎂 ${fmtBirthday(p.birthday)}` : "🎂 birthday not entered yet"));
    head.appendChild(meta);
    const role = el("select", "role-pick");
    role.setAttribute("aria-label", `Role for ${p.name}`);
    role.innerHTML = `<option value="">—</option><option value="mother">Mom</option><option value="father">Dad</option>`;
    role.value = p.parentRole || "";
    role.addEventListener("change", async () => {
      role.blur(); // let the page redraw right away so the picker below appears
      await updateDoc(doc(profilesCol, p.id), { parentRole: role.value || null });
      renderFamily();
      toast(role.value ? `${p.name} marked as ${role.value === "mother" ? "a mom" : "a dad"} ✓` : "Saved ✓");
    });
    head.appendChild(role);
    card.appendChild(head);
    if (p.parentRole) card.appendChild(renderReminderPicker(p, people));
    box.appendChild(card);
  });
}
// Who a phoneless kid's reminder goes to: whoever manages their list.
const managerOf = (kid) => profilesCache.find((x) => x.selfDevice && x.selfDevice === kid.ownerDevice) || null;
function renderReminderPicker(parent, people) {
  const day = parent.parentRole === "mother" ? "Mother's Day" : "Father's Day";
  const kidsBox = el("div", "kids-box");
  kidsBox.appendChild(el("div", "kids-title", `${parent.parentRole === "mother" ? "💐" : "👔"} Who gets the ${day} reminder for ${esc(parent.name)}?`));
  kidsBox.appendChild(el("div", "kids-help",
    `Tick ${esc(parent.name)}'s kids and spouse. A kid without a phone needs a list first (button below) — their reminder goes to whoever manages that list.`));
  const chips = el("div", "kid-chips");
  const picked = new Set(Array.isArray(parent.kids) ? parent.kids : []);
  people.filter((k) => k.id !== parent.id).forEach((k) => {
    const chip = el("label", "kid-chip" + (picked.has(k.id) ? " on" : ""));
    const cb = el("input"); cb.type = "checkbox"; cb.checked = picked.has(k.id);
    chip.appendChild(cb);
    chip.appendChild(document.createTextNode(" " + k.name + (k.managed ? " (no phone)" : "")));
    cb.addEventListener("change", async () => {
      chip.classList.toggle("on", cb.checked);
      await updateDoc(doc(profilesCol, parent.id), { kids: cb.checked ? arrayUnion(k.id) : arrayRemove(k.id) });
    });
    chips.appendChild(chip);
  });
  kidsBox.appendChild(chips);

  const add = el("button", "btn btn-ghost btn-sm add-kid-btn", "+ Add a kid without a phone");
  add.type = "button";
  add.addEventListener("click", async () => {
    const id = await createManagedList(`Add ${parent.name}'s kid`, "Makes a list you manage for them (like any list for someone without a phone).");
    if (!id) return;
    await updateDoc(doc(profilesCol, parent.id), { kids: arrayUnion(id) });
    toast(`Added ✓ — ${day} reminders for ${parent.name} will come to you for them`);
  });
  kidsBox.appendChild(add);

  // Plain-English summary of who will actually be reminded.
  const parentDevices = new Set([parent.selfDevice, parent.ownerDevice].filter(Boolean));
  const going = new Map(), skipped = [];
  [...picked].map((id) => profilesCache.find((x) => x.id === id)).filter(Boolean).forEach((k) => {
    const to = k.managed ? managerOf(k) : k;
    if (!to) { skipped.push(`${k.name} (their list's manager isn't set up)`); return; }
    if (parentDevices.has(to.selfDevice)) {
      skipped.push(k.managed ? `${k.name} — ${parent.name} manages their list, and can't be reminded about their own day` : k.name);
      return;
    }
    if (!going.has(to.name)) going.set(to.name, []);
    if (k.managed) going.get(to.name).push(k.name);
  });
  const sum = el("div", "kids-summary" + (going.size ? "" : " none"));
  sum.innerHTML = going.size
    ? "✅ Reminder goes to: " + [...going].map(([n, forKids]) => `<b>${esc(n)}</b>${forKids.length ? ` (for ${esc(forKids.join(", "))})` : ""}`).join(", ")
    : "⚠️ Nobody will get this reminder yet.";
  if (skipped.length) sum.innerHTML += `<div class="kids-skip">Skipped: ${skipped.map(esc).join("; ")}. Tick ${esc(parent.name)}'s spouse so someone still gets it.</div>`;
  kidsBox.appendChild(sum);
  return kidsBox;
}

$("#familyCard").addEventListener("click", () => nav("#/family"));
$("#backHomeFamily").addEventListener("click", () => nav("#/"));

// --- Identity recovery -----------------------------------------------------
// A device id lives in localStorage, so clearing browser data used to orphan
// someone from their own list: the app saw them as a new person, their list
// showed up under "other people's lists", and they could no longer edit it
// (and could see collaborators' activity on it). These keep the link intact.

let selfProfileCreated = false;
const sameName = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
// The profile this device is the person of.
const findMyProfile = () => profilesCache.find((p) => p.selfDevice === ME) || null;

// Runs on every profiles snapshot: make sure our stored id points at the real
// document, and only create a profile when this device genuinely has none.
function reconcileSelfProfile() {
  if (!myName) return;
  const mine = findMyProfile();
  if (mine) {
    if (mine.id !== myProfileId) {
      const stray = myProfileId;
      myProfileId = mine.id;
      localStorage.setItem("wl_profile_id", myProfileId);
      if (stray) dropEmptyProfile(stray);
    }
    return;
  }
  if (!selfProfileCreated) { selfProfileCreated = true; claimOrCreate(); }
}

// This device has no profile. If a list already exists under the same name,
// offer it rather than quietly making a second one.
async function claimOrCreate() {
  const claimed = await maybeClaimExisting(myName);
  if (!claimed) ensureSelfProfile();
}

// Remove a leftover duplicate profile, but only if nothing is on it.
async function dropEmptyProfile(id) {
  try {
    const snap = await getDocs(query(itemsCol, where("profileId", "==", id)));
    if (snap.size > 0) return;
    await deleteDoc(doc(profilesCol, id));
  } catch (e) { /* best effort */ }
}

// At the name gate: if a list already exists under this name on another
// device, offer to take it back instead of silently creating a duplicate.
async function maybeClaimExisting(name) {
  const match = profilesCache.find((p) =>
    !p.managed && p.selfDevice && p.selfDevice !== ME && sameName(p.name, name));
  if (!match) return false;
  const n = itemCounts[match.id] || 0;
  const ok = await openModal({
    title: "Is this your list?",
    hint: `There's already a list for ${match.name}${n ? ` with ${n} item${n === 1 ? "" : "s"}` : ""}. `
      + "If that's yours — say from another browser, or before you cleared your history — take it back. "
      + "Otherwise start a separate list.",
    fields: [],
    submit: "Yes, that's mine",
    cancel: "No, start fresh"
  });
  if (!ok) return false;
  const stray = myProfileId;
  myProfileId = match.id;
  localStorage.setItem("wl_profile_id", myProfileId);
  await updateDoc(doc(profilesCol, match.id), {
    name, selfDevice: ME, ownerDevice: ME, updatedAt: serverTimestamp()
  }).catch((e) => console.warn("claim failed", e));
  if (stray && stray !== match.id) dropEmptyProfile(stray);
  toast("Welcome back — this is your list again ✓");
  return true;
}
$("#nameForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = $("#nameInput").value.trim();
  if (!v) return;
  myName = v;
  localStorage.setItem("wl_name", myName);
  const claimed = await maybeClaimExisting(v);
  if (!claimed) { selfProfileCreated = true; ensureSelfProfile(); }
  startApp();
});

// ---------------------------------------------------------------------------
// App boot + top bar
// ---------------------------------------------------------------------------
function startApp() {
  $("#nameGate").classList.add("hidden");
  $("#app").classList.remove("hidden");
  $("#whoami").textContent = myName;
  $("#homeName").textContent = myName;
  startProfilesListener();
  startCountsListener();
  refreshLog();
  api("/tick", {}).catch(() => {}); // lets the server run today's gift reminders
  if (!consumeInvite()) route();
}
$("#homeBtn").addEventListener("click", () => nav("#/"));
$("#backHomeMine").addEventListener("click", () => nav("#/"));
$("#backHomeOthers").addEventListener("click", () => nav("#/"));
document.querySelectorAll("[data-nav]").forEach((b) =>
  b.addEventListener("click", () => nav(b.dataset.nav === "mine" ? "#/mine" : "#/others")));

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
// kind "list":   the list itself changed (owner added something, a sale)
// kind "collab": collaborator activity — must never reach the list's owner
function notify(profileId, kind, title, body) {
  const prof = profilesCache.find((p) => p.id === profileId);
  const exclude = [ME];
  if (kind === "collab" && prof && !prof.managed) {
    if (prof.selfDevice) exclude.push(prof.selfDevice);
    if (prof.ownerDevice) exclude.push(prof.ownerDevice);
  }
  api("/notify", { profileId, title, body: body || "", url: "/#/list/" + profileId, exclude })
    .catch((e) => console.warn("notify failed", e));
}
const listName = (id) => profileName(id);
const possessive = (n) => n + (/s$/i.test(n) ? "'" : "'s");
// "2026-12-31" -> "Dec 31"
const niceDate = (d) => {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const saleDetails = (it, salePrice, deadline) =>
  it.description + (salePrice != null ? ` — now ${money(salePrice)}` : "")
  + (salePrice != null && it.price ? ` (was ${money(it.price)})` : "")
  + (deadline ? `, until ${niceDate(deadline)}` : "");

// Invites arrive as ?invite=<profileId> (from a share link, or baked into the
// installed app's start URL). Each one opens that list once.
const INVITE_RE = /^p_[a-z0-9]{2,48}$/;
function captureInvite() {
  const params = new URLSearchParams(location.search);
  const inv = params.get("invite");
  if (inv && INVITE_RE.test(inv) && !localStorage.getItem("wl_invite_used_" + inv)) {
    localStorage.setItem("wl_pending_invite", inv);
  }
}
function consumeInvite() {
  const inv = localStorage.getItem("wl_pending_invite");
  localStorage.removeItem("wl_pending_invite");
  if (location.search) history.replaceState(null, "", location.pathname + location.hash);
  if (!inv) return false;
  localStorage.setItem("wl_invite_used_" + inv, "1");
  nav("#/list/" + inv);
  return true;
}

$("#bellBtn").addEventListener("click", () => nav("#/notifications"));
$("#backHomeNotify").addEventListener("click", () => nav("#/"));

// Follow state for the list on screen
let followState = null;
function renderFollowToggle() {
  const btn = $("#followToggle");
  if (!followState) { $("#followRow").classList.add("hidden"); return; }
  $("#followRow").classList.remove("hidden");
  const on = !followState.muted;
  btn.className = "follow-toggle" + (on ? " on" : "");
  btn.innerHTML = on
    ? `<span class="sw"></span><span>🔔 Notifications on for this list</span>`
    : `<span class="sw"></span><span>🔕 Muted — tap to turn on</span>`;
}
async function followList(profileId) {
  followState = null; renderFollowToggle();
  try {
    const r = await api("/follow", { deviceId: ME, profileId });
    if (listProfileId === profileId) { followState = r; renderFollowToggle(); }
  } catch (e) { console.warn("follow failed", e); }
}
async function setMuted(profileId, muted) {
  await api("/mute", { deviceId: ME, profileId, muted });
}
$("#followToggle").addEventListener("click", async () => {
  if (!followState || !listProfileId) return;
  const muted = !followState.muted;
  followState = { ...followState, muted }; renderFollowToggle();
  try {
    await setMuted(listProfileId, muted);
    toast(muted ? `Muted ${listName(listProfileId)} 🔕` : `You'll get updates about ${listName(listProfileId)} 🔔`);
  } catch { followState = { ...followState, muted: !muted }; renderFollowToggle(); toast("Couldn't change that — check your connection"); }
});

// ---- Personal notification log + unread badge -------------------------------
let logEntries = [];
let unreadCount = 0;
function applyUnread(n) {
  unreadCount = Math.max(0, n | 0);
  const c = $("#bellCount");
  c.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
  c.classList.toggle("hidden", unreadCount === 0);
  $("#bellBtn").setAttribute("aria-label", unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications");
  setIconBadge(unreadCount);
}
async function refreshLog() {
  try {
    const r = await api(`/log?deviceId=${encodeURIComponent(ME)}`);
    logEntries = r.entries || [];
    applyUnread(r.unread || 0);
    if (currentView === "notify") renderLog();
  } catch (e) { console.warn("log refresh failed", e); }
}
function timeAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 7 * 86400) { const d = Math.floor(s / 86400); return d === 1 ? "yesterday" : `${d} days ago`; }
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function renderLog() {
  const box = $("#logList");
  box.innerHTML = "";
  $("#logEmpty").classList.toggle("hidden", logEntries.length > 0);
  $("#markAllReadBtn").disabled = unreadCount === 0;
  $("#clearLogBtn").disabled = logEntries.length === 0;
  logEntries.forEach((e) => {
    const row = el("button", "log-item" + (e.read ? "" : " unread"));
    row.type = "button";
    row.innerHTML = `<span class="log-dot"></span>
      <span class="log-main"><span class="log-title">${esc(e.title)}</span>
      ${e.body ? `<span class="log-body">${esc(e.body)}</span>` : ""}
      <span class="log-time">${esc(timeAgo(e.ts))}</span></span>`;
    row.addEventListener("click", async () => {
      if (!e.read) {
        e.read = true; applyUnread(unreadCount - 1);
        api("/read", { deviceId: ME, ids: [e.id] }).then((r) => applyUnread(r.unread)).catch(() => {});
      }
      const hash = (e.url || "/").replace(/^\//, "") || "#/";
      nav(hash.startsWith("#") ? hash : "#/");
    });
    box.appendChild(row);
  });
}
$("#markAllReadBtn").addEventListener("click", async () => {
  logEntries.forEach((e) => (e.read = true));
  applyUnread(0); renderLog();
  try { applyUnread((await api("/read", { deviceId: ME })).unread); toast("All caught up ✓"); }
  catch { toast("Couldn't reach the server"); refreshLog(); }
});
$("#clearLogBtn").addEventListener("click", async () => {
  if (!await confirmModal("Clear your notification log?", "This removes every notification from this list. It can't be undone.", "Clear")) return;
  logEntries = []; applyUnread(0); renderLog();
  try { await api("/clear-log", { deviceId: ME }); toast("Log cleared"); }
  catch { toast("Couldn't reach the server"); refreshLog(); }
});
// Keep the count fresh: when the app comes back on screen, and whenever the
// service worker receives or opens a notification.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && myName) refreshLog(); });
if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
  navigator.serviceWorker.addEventListener("message", (ev) => { if (ev.data && ev.data.type === "log-changed") refreshLog(); });
}

async function openNotifications() {
  showView("notifyView", "notify");
  renderLog();
  refreshLog();
  const box = $("#followList");
  box.innerHTML = `<div class="muted">Loading…</div>`;
  let follows = [];
  try { follows = (await api(`/follows?deviceId=${encodeURIComponent(ME)}`)).follows || []; }
  catch { box.innerHTML = `<div class="muted">Couldn't load your notification settings. Check your connection.</div>`; return; }
  if (currentView !== "notify") return;
  // Only lists that still exist, and never your own.
  const rows = follows
    .map((f) => ({ ...f, prof: profilesCache.find((p) => p.id === f.profileId) }))
    .filter((f) => f.prof && f.prof.selfDevice !== ME)
    .sort((a, b) => (a.prof.name || "").localeCompare(b.prof.name || ""));
  box.innerHTML = "";
  $("#followEmpty").classList.toggle("hidden", rows.length > 0);
  rows.forEach((f) => {
    const row = el("div", "follow-item");
    const av = el("div", "avatar", esc((f.prof.name || "?")[0].toUpperCase()));
    av.style.background = avatarColor(f.prof.id);
    row.appendChild(av);
    const meta = el("div", "user-meta");
    meta.appendChild(el("div", "user-name", esc(f.prof.name)));
    const sub = el("div", "user-count", f.muted ? "Muted" : "Notifications on");
    meta.appendChild(sub);
    row.appendChild(meta);
    const sw = el("button", "switch" + (f.muted ? "" : " on"));
    sw.type = "button";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", String(!f.muted));
    sw.setAttribute("aria-label", `Notifications for ${f.prof.name}`);
    sw.innerHTML = "<span></span>";
    sw.addEventListener("click", async () => {
      const muted = !f.muted;
      f.muted = muted;
      sw.classList.toggle("on", !muted); sw.setAttribute("aria-checked", String(!muted));
      sub.textContent = muted ? "Muted" : "Notifications on";
      try { await setMuted(f.profileId, muted); }
      catch { f.muted = !muted; sw.classList.toggle("on", muted); sub.textContent = f.muted ? "Muted" : "Notifications on"; toast("Couldn't change that — check your connection"); }
    });
    row.appendChild(sw);
    box.appendChild(row);
  });
}
$("#testNotifyBtn").addEventListener("click", async () => {
  const b = $("#testNotifyBtn");
  b.disabled = true;
  try {
    const { result } = await api("/test", { deviceId: ME });
    toast(result === "sent" ? "Sent — it should pop up in a moment" : "Couldn't send it. Try closing and reopening the app.");
    refreshLog();
  } catch { toast("Couldn't reach the server"); }
  b.disabled = false;
});

// ---------------------------------------------------------------------------
// Router — each list gets its own hash "page"
// ---------------------------------------------------------------------------
const VIEWS = ["homeView", "myListsView", "editListView", "othersView", "listView", "notifyView", "familyView"];
let currentView = "home";
function nav(hash) { if (location.hash === hash) route(); else location.hash = hash; }

function showView(view, name) {
  VIEWS.forEach((v) => $("#" + v).classList.toggle("hidden", v !== view));
  currentView = name;
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);
function route() {
  if (!myName) { showGate(); return; }
  stopScoped();
  followState = null;
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  switch (parts[0]) {
    case "mine": openMyLists(); break;
    case "edit": openEditList(parts[1]); break;
    case "others": openOthers(); break;
    case "list": openList(parts[1]); break;
    case "notifications": openNotifications(); break;
    case "family": openFamily(); break;
    default: showView("homeView", "home");
  }
}

// ---------------------------------------------------------------------------
// Scoped listeners (per-view) — cleaned on every route change
// ---------------------------------------------------------------------------
let scoped = [];
let collabDocUnsubs = {};
function stopScoped() {
  scoped.forEach((u) => { try { u(); } catch {} });
  scoped = [];
  Object.values(collabDocUnsubs).forEach((u) => { try { u(); } catch {} });
  collabDocUnsubs = {};
}

// If a sale deadline has passed, persist the revert.
function autoRevertSales(list) {
  list.forEach((it) => {
    if (saleExpired(it)) {
      updateDoc(doc(itemsCol, it.id), { onSale: false }).catch(() => {});
      it.onSale = false;
    }
  });
}

// ===========================================================================
// MY LISTS (picker)
// ===========================================================================
function openMyLists() {
  showView("myListsView", "mine");
  renderMyLists();
}
function renderMyLists() {
  const box = $("#myListsBox");
  box.innerHTML = "";
  const mine = profilesCache
    .filter((p) => p.ownerDevice === ME && p.name)
    .sort((a, b) => (a.selfDevice ? -1 : 1) - (b.selfDevice ? -1 : 1));
  // guarantee my own list shows even before the snapshot arrives
  if (!mine.find((p) => p.id === myProfileId)) {
    mine.unshift({ id: myProfileId, name: myName, ownerDevice: ME, selfDevice: ME, managed: false });
  }
  mine.forEach((p) => {
    const row = el("button", "user-row");
    const av = el("div", "avatar", esc((p.name || "?")[0].toUpperCase()));
    av.style.background = avatarColor(p.id);
    row.appendChild(av);
    const meta = el("div", "user-meta");
    meta.appendChild(el("div", "user-name", esc(p.name) + (p.selfDevice ? " (you)" : "")));
    meta.appendChild(el("div", "user-count",
      `${countLabel(p.id)} · ${p.managed ? "managed list" : "your wishlist"} · tap to edit →`));
    row.appendChild(meta);
    row.appendChild(el("div", "chev", "›"));
    row.addEventListener("click", () => nav("#/edit/" + p.id));
    box.appendChild(row);
  });
}
async function createManagedList(title = "New list for someone", hint = "For people who don't have a phone — you'll manage this list for them.") {
  const r = await openModal({
    title, hint,
    fields: [
      { key: "name", label: "Their name", placeholder: "e.g. Ellie", required: true },
      { key: "bday", label: "Their birthday", type: "birthday" }
    ],
    submit: "Create list"
  });
  if (!r || !r.name || !r.name.trim() || !r.bday) return null;
  const id = rid("p_");
  await setDoc(doc(profilesCol, id), {
    name: r.name.trim(), ownerDevice: ME, selfDevice: null, managed: true, birthday: r.bday,
    createdBy: ME, createdAt: serverTimestamp()
  });
  return id;
}
$("#addManagedBtn").addEventListener("click", async () => {
  const id = await createManagedList();
  if (!id) return;
  toast("List created ✓");
  nav("#/edit/" + id);
});

// ===========================================================================
// EDIT A LIST I OWN
// ===========================================================================
let editProfileId = null;
let editItems = [];

async function openEditList(profileId) {
  if (!profileId) { nav("#/mine"); return; }
  editProfileId = profileId;
  showView("editListView", "edit");

  let prof = profilesCache.find((p) => p.id === profileId);
  if (!prof) { const d = await safeGetDoc(doc(profilesCol, profileId)); prof = d && d.exists() ? { id: profileId, ...d.data() } : null; }
  // Only the owner device may edit.
  if (prof && prof.ownerDevice !== ME) { toast("That's not your list to edit"); nav("#/list/" + profileId); return; }

  $("#editListTitle").textContent = (prof?.selfDevice === ME ? "My Wishlist" : (prof?.name || "List"));
  $("#managedActions").classList.toggle("hidden", !(prof && prof.managed));
  updateBirthdayButton();
  $("#addItemForm").classList.add("hidden");
  $("#addItemForm").reset();

  const q = query(itemsCol, where("profileId", "==", profileId));
  const unsub = onSnapshot(q, (snap) => {
    editItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    editItems.sort((a, b) => (a.priority || 999) - (b.priority || 999));
    fillNewPriorityPicker();
    autoRevertSales(editItems);
    renderEditItems();
  }, snapErr);
  scoped.push(unsub);
}

$("#backToMine").addEventListener("click", () => nav("#/mine"));

$("#shareListBtn").addEventListener("click", () => shareList(editProfileId));
$("#bdayBtn").addEventListener("click", () => changeBirthday(editProfileId));
$("#giftCoordBtn").addEventListener("click", () => nav("#/list/" + editProfileId));
function listUrl(profileId) {
  return location.origin + "/?invite=" + profileId;
}
async function fallbackCopy(url) {
  try { await navigator.clipboard.writeText(url); toast("Link copied — paste it to anyone ✓"); }
  catch { window.prompt("Copy this link and share it:", url); }
}
async function shareList(profileId) {
  if (!profileId) return;
  const url = listUrl(profileId);
  const prof = profilesCache.find((p) => p.id === profileId);
  const who = prof && prof.selfDevice === ME ? "my" : `${prof?.name || "this"}'s`;
  if (navigator.share) {
    try {
      await navigator.share({ title: "Wishlist", text: `Help pick gifts from ${who} wishlist:`, url });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return; // user closed the share sheet
      // otherwise fall through to copying
    }
  }
  fallbackCopy(url);
}

$("#renameListBtn").addEventListener("click", async () => {
  const cur = profilesCache.find((p) => p.id === editProfileId);
  const r = await openModal({
    title: "Rename list",
    fields: [{ key: "name", label: "Name", value: cur?.name || "", required: true }]
  });
  if (!r || !r.name.trim()) return;
  await updateDoc(doc(profilesCol, editProfileId), { name: r.name.trim() });
  $("#editListTitle").textContent = r.name.trim();
  toast("Renamed ✓");
});

$("#deleteListBtn").addEventListener("click", async () => {
  const cur = profilesCache.find((p) => p.id === editProfileId);
  if (!await confirmModal(`Delete "${cur?.name}"?`, "This removes the list and everything on it. It can't be undone.")) return;
  const goneName = cur?.name || "A";
  const goneId = editProfileId;
  await deleteList(editProfileId);
  toast("List deleted");
  api("/notify", { profileId: goneId, title: `${possessive(goneName)} list was deleted`, body: "", url: "/#/others", exclude: [ME] }).catch(() => {});
  nav("#/mine");
});

async function deleteList(profileId) {
  const batch = writeBatch(db);
  const its = await getDocs(query(itemsCol, where("profileId", "==", profileId)));
  its.forEach((d) => { batch.delete(d.ref); batch.delete(doc(collabCol, d.id)); });
  const ideas = await getDocs(query(ideasCol, where("profileId", "==", profileId)));
  ideas.forEach((d) => { batch.delete(d.ref); batch.delete(doc(collabCol, d.id)); });
  batch.delete(doc(profilesCol, profileId));
  await batch.commit().catch((e) => console.warn(e));
}

function renderEditItems() {
  const box = $("#ownerItems");
  box.innerHTML = "";
  $("#ownerEmpty").classList.toggle("hidden", editItems.length > 0);
  editItems.forEach((it) => box.appendChild(renderOwnerItem(it)));
}

// --- the price/desc/notes top block, shared everywhere ---
// The badge spells out the rank ("#1 priority") so it's clear the order is
// deliberate, not just the order things were added.
function itemTop(it, badgeText, badgeSale, badgeLabel = "priority") {
  const top = el("div", "item-top");
  const num = typeof badgeText === "number" ? "#" + badgeText : badgeText;
  const badge = el("div", "prio-badge" + (badgeSale ? " sale" : "") + (badgeText === 1 ? " top" : ""),
    `<span class="prio-num">${esc(num)}</span><span class="prio-lbl">${esc(badgeLabel)}</span>`);
  badge.title = typeof badgeText === "number" ? `Priority ${badgeText}` : badgeLabel;
  top.appendChild(badge);
  const body = el("div", "item-body");
  const descText = esc(it.description || "Untitled");
  body.appendChild(el("div", "item-desc",
    it.link
      ? `<a class="desc-link" href="${esc(it.link)}" target="_blank" rel="noopener">${descText}<span class="ext">↗</span></a>`
      : descText));
  const active = isActiveSale(it);
  const hasSalePrice = active && it.salePrice != null;
  const line = el("div", "price-line");
  if (active) line.appendChild(el("span", "sale-tag", "On sale"));
  if (hasSalePrice) {
    line.appendChild(el("span", "price", money(it.salePrice)));
    line.appendChild(el("span", "price-old", money(it.price)));
  } else if (it.price != null) {
    line.appendChild(el("span", "price", money(it.price)));
  }
  body.appendChild(line);
  if (active && it.saleDeadline) {
    const revert = hasSalePrice ? ` (reverts to ${money(it.price)})` : "";
    body.appendChild(el("div", "deadline", `⏰ Sale ends ${it.saleDeadline}${revert}`));
  }
  // The raw link URL is intentionally hidden; the title above stays clickable.
  if (it.notes) body.appendChild(el("div", "item-notes", "📝 " + esc(it.notes)));
  top.appendChild(body);
  return top;
}

function renderOwnerItem(it) {
  const active = isActiveSale(it);
  const card = el("div", "item" + (active ? " on-sale" : ""));
  card.appendChild(itemTop(it, it.priority ?? "–", active));

  const controls = el("div", "item-controls");
  const prioWrap = el("label", "prio-edit", "Priority:");
  // A picker, not a typed number: it works the same on every phone.
  const prioInput = el("select");
  const count = Math.max(editItems.length, it.priority || 1);
  for (let n = 1; n <= count; n++) {
    const o = el("option", "", n === 1 ? "1 (top)" : String(n));
    o.value = String(n);
    prioInput.appendChild(o);
  }
  prioInput.value = String(it.priority || count);
  prioInput.setAttribute("aria-label", "Priority");
  prioInput.addEventListener("change", () => setPriority(it.id, parseInt(prioInput.value, 10)));
  prioWrap.appendChild(prioInput);
  controls.appendChild(prioWrap);

  const editBtn = el("button", "btn btn-ghost btn-sm", "Edit");
  editBtn.addEventListener("click", () => editItemPrompts(it));
  controls.appendChild(editBtn);
  const delBtn = el("button", "btn btn-danger btn-sm", "Delete");
  delBtn.addEventListener("click", () => deleteItem(it));
  controls.appendChild(delBtn);
  card.appendChild(controls);

  // sale editor
  const sale = el("div", "sale-fields");
  const checkLbl = el("label", "check-row");
  const chk = el("input"); chk.type = "checkbox"; chk.checked = !!it.onSale && !saleExpired(it);
  checkLbl.appendChild(chk);
  checkLbl.appendChild(document.createTextNode(" This item is currently on sale"));
  sale.appendChild(checkLbl);

  const inputs = el("div", "inline-row");
  const spWrap = el("div", "field"); spWrap.innerHTML = "<label>Sale price (optional)</label>";
  const sp = el("input"); sp.type = "number"; sp.min = "0"; sp.step = "0.01"; sp.value = it.salePrice ?? ""; sp.placeholder = "optional";
  spWrap.appendChild(sp);
  const ddWrap = el("div", "field"); ddWrap.innerHTML = "<label>Sale deadline (optional)</label>";
  const dd = el("input"); dd.type = "date"; dd.value = it.saleDeadline || "";
  ddWrap.appendChild(dd);
  inputs.appendChild(spWrap); inputs.appendChild(ddWrap);
  sale.appendChild(inputs);
  const saveSale = el("button", "btn btn-primary btn-sm", "Save sale");
  saveSale.style.marginTop = "10px";
  sale.appendChild(saveSale);

  const sync = () => { inputs.style.display = chk.checked ? "grid" : "none"; saveSale.style.display = chk.checked ? "inline-block" : "none"; };
  sync();
  chk.addEventListener("change", async () => {
    sync();
    if (!chk.checked) {
      const wasOnSale = isActiveSale(it);
      await updateDoc(doc(itemsCol, it.id), { onSale: false });
      toast("Sale removed");
      if (wasOnSale) notify(it.profileId, "list", `Sale ended on ${possessive(listName(it.profileId))} list`,
        `${it.description} is back to ${money(it.price)}`);
    }
  });
  saveSale.addEventListener("click", async () => {
    const v = sp.value.trim() === "" ? null : parseFloat(sp.value);
    if (v !== null && isNaN(v)) { toast("That sale price isn't a number"); return; }
    const deadline = dd.value || null;
    if (deadline && deadline < todayStr()) { toast("Deadline can't be in the past"); return; }
    const wasOnSale = isActiveSale(it);
    await updateDoc(doc(itemsCol, it.id), { onSale: true, salePrice: v, saleDeadline: deadline });
    toast("Sale saved ✓");
    const who = possessive(listName(it.profileId));
    if (!wasOnSale) {
      notify(it.profileId, "list", `🏷️ On sale from ${who} list`, saleDetails(it, v, deadline));
    } else if ((it.salePrice ?? null) !== v || (it.saleDeadline || null) !== deadline) {
      notify(it.profileId, "list", `🏷️ Sale updated on ${who} list`, saleDetails(it, v, deadline));
    }
  });
  card.appendChild(sale);
  return card;
}

// add item
// Priority choices for a new item: 1..N to slot it in, or the bottom (default).
function fillNewPriorityPicker() {
  const sel = $("#f_priority");
  const keep = sel.value;
  sel.innerHTML = "";
  const bottom = el("option", "", "Bottom of list"); bottom.value = ""; sel.appendChild(bottom);
  for (let n = 1; n <= editItems.length; n++) {
    const o = el("option", "", n === 1 ? "1 (top — most wanted)" : String(n));
    o.value = String(n);
    sel.appendChild(o);
  }
  sel.value = keep && Number(keep) <= editItems.length ? keep : "";
}
$("#addItemBtn").addEventListener("click", () => {
  fillNewPriorityPicker();
  $("#addItemForm").classList.toggle("hidden");
});
$("#cancelAddBtn").addEventListener("click", () => { $("#addItemForm").classList.add("hidden"); $("#addItemForm").reset(); $("#f_saleFields").classList.add("hidden"); });
$("#f_onsale").addEventListener("change", (e) => $("#f_saleFields").classList.toggle("hidden", !e.target.checked));
$("#addItemForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const desc = $("#f_desc").value.trim();
  const price = parseFloat($("#f_price").value);
  if (!desc || isNaN(price)) { toast("Description and price are required"); return; }
  const onSale = $("#f_onsale").checked;
  const spVal = $("#f_saleprice").value.trim();
  const salePrice = (!onSale || spVal === "") ? null : parseFloat(spVal);
  if (salePrice !== null && isNaN(salePrice)) { toast("That sale price isn't a number"); return; }
  let saleDeadline = onSale ? ($("#f_saledeadline").value || null) : null;
  if (saleDeadline && saleDeadline < todayStr()) { toast("Deadline can't be in the past"); return; }
  const base = {
    profileId: editProfileId, ownerName: profileName(editProfileId),
    link: fixLink($("#f_link").value), description: desc, price,
    onSale, salePrice, saleDeadline,
    notes: $("#f_notes").value.trim() || null, createdAt: serverTimestamp()
  };
  const newRef = doc(itemsCol);
  const priority = parseInt($("#f_priority").value, 10);
  if (!priority || priority < 1) {
    base.priority = editItems.reduce((m, i) => Math.max(m, i.priority || 0), 0) + 1;
    await setDoc(newRef, base);
  } else {
    await insertAtPriority(newRef, base, priority);
  }
  $("#addItemForm").reset();
  $("#f_saleFields").classList.add("hidden");
  $("#addItemForm").classList.add("hidden");
  toast("Added ✓");
  notify(editProfileId, "list",
    onSale ? `🏷️ ${possessive(listName(editProfileId))} list: new item on sale` : `${listName(editProfileId)} added to their list`,
    desc + (onSale && salePrice !== null ? ` — on sale for ${money(salePrice)}` : ""));
});

async function insertAtPriority(newRef, data, priority) {
  const ordered = [...editItems].sort((a, b) => (a.priority || 999) - (b.priority || 999));
  const clamped = Math.min(Math.max(priority, 1), ordered.length + 1);
  ordered.splice(clamped - 1, 0, { id: newRef.id, _new: true, ...data });
  const batch = writeBatch(db);
  ordered.forEach((it, idx) => {
    const p = idx + 1;
    if (it._new) batch.set(newRef, { ...data, priority: p });
    else if (it.priority !== p) batch.update(doc(itemsCol, it.id), { priority: p });
  });
  await batch.commit();
}

async function setPriority(itemId, priority) {
  if (!priority || priority < 1) { toast("Enter a number 1 or higher"); return; }
  const ordered = [...editItems].sort((a, b) => (a.priority || 999) - (b.priority || 999));
  const idx = ordered.findIndex((i) => i.id === itemId);
  if (idx === -1) return;
  const [moved] = ordered.splice(idx, 1);
  const clamped = Math.min(Math.max(priority, 1), ordered.length + 1);
  ordered.splice(clamped - 1, 0, moved);
  const batch = writeBatch(db);
  ordered.forEach((it, i) => { const p = i + 1; if (it.priority !== p) batch.update(doc(itemsCol, it.id), { priority: p }); });
  await batch.commit();
  toast("Reordered ✓");
}

async function deleteItem(it) {
  if (!await confirmModal(`Delete "${it.description}"?`, "This removes it from the list.")) return;
  await deleteDoc(doc(itemsCol, it.id));
  await deleteDoc(doc(collabCol, it.id)).catch(() => {});
  const remaining = editItems.filter((i) => i.id !== it.id).sort((a, b) => (a.priority || 999) - (b.priority || 999));
  const batch = writeBatch(db);
  remaining.forEach((r, i) => { if (r.priority !== i + 1) batch.update(doc(itemsCol, r.id), { priority: i + 1 }); });
  await batch.commit().catch(() => {});
  toast("Deleted");
  notify(it.profileId, "list", `${listName(it.profileId)} removed something from their list`,
    `“${it.description}” is no longer on the list`);
}

async function editItemPrompts(it) {
  const r = await openModal({
    title: "Edit item",
    fields: [
      { key: "desc", label: "Description", value: it.description || "", required: true },
      { key: "price", label: "Current price", type: "number", value: it.price ?? "", required: true },
      { key: "link", label: "Link (optional)", value: it.link || "", placeholder: "https://..." },
      { key: "notes", label: "Notes (optional)", type: "textarea", value: it.notes || "" }
    ]
  });
  if (!r) return;
  const price = parseFloat(r.price);
  if (isNaN(price)) { toast("That price isn't a number"); return; }
  await updateDoc(doc(itemsCol, it.id), {
    description: r.desc || it.description, price,
    link: fixLink(r.link), notes: r.notes || null
  });
  toast("Saved ✓");
  if (Number(it.price) !== price) {
    notify(it.profileId, "list", `${price < Number(it.price) ? "📉 Price drop" : "Price change"} on ${possessive(listName(it.profileId))} list`,
      `${r.desc || it.description}: ${money(it.price)} → ${money(price)}`);
  }
}

// ===========================================================================
// OTHERS (directory)
// ===========================================================================
function openOthers() { showView("othersView", "others"); renderOthers(); }
function renderOthers() {
  const box = $("#userList");
  box.innerHTML = "";
  const others = profilesCache
    .filter((p) => p.ownerDevice !== ME && p.name)
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  $("#usersEmpty").classList.toggle("hidden", others.length > 0);
  others.forEach((p) => {
    const row = el("button", "user-row");
    const av = el("div", "avatar", esc((p.name || "?")[0].toUpperCase()));
    av.style.background = avatarColor(p.id);
    row.appendChild(av);
    const meta = el("div", "user-meta");
    meta.appendChild(el("div", "user-name", esc(p.name)));
    meta.appendChild(el("div", "user-count", `${countLabel(p.id)} · view & collaborate →`));
    row.appendChild(meta);
    row.appendChild(el("div", "chev", "›"));
    row.addEventListener("click", () => nav("#/list/" + p.id));
    box.appendChild(row);
  });
}

// ===========================================================================
// COLLABORATE ON A LIST
// ===========================================================================
let listProfileId = null;
let ownerItemsCache = [];
let ideaItemsCache = [];
let collabData = {};

async function openList(profileId) {
  if (!profileId) { nav("#/others"); return; }
  listProfileId = profileId;
  ownerItemsCache = []; ideaItemsCache = []; collabData = {};
  showView("listView", "list");
  $("#addIdeaForm").classList.add("hidden");
  $("#addIdeaForm").reset();

  let prof = profilesCache.find((p) => p.id === profileId);
  if (!prof) { const d = await safeGetDoc(doc(profilesCol, profileId)); prof = d && d.exists() ? { id: profileId, ...d.data() } : null; }
  // Only your OWN personal list bounces to edit mode — a list you manage for
  // someone else (e.g. a child) is fully collaborable by you too.
  if (prof && prof.selfDevice === ME) { nav("#/edit/" + profileId); return; }
  // Never render collaboration data for a list we couldn't identify: we can't
  // prove the viewer isn't its owner.
  if (!prof) {
    $("#listTitle").textContent = "List not found";
    $("#listBday").classList.add("hidden");
    $(".collab-note").classList.add("hidden");
    $("#ownerNote").classList.add("hidden");
    $("#addIdeaBtn").classList.add("hidden");
    $("#collabItems").innerHTML = "";
    $("#collabEmpty").classList.remove("hidden");
    $("#collabEmpty").textContent = "We couldn't find that list. It may have been removed.";
    return;
  }
  $("#addIdeaBtn").classList.remove("hidden");
  $("#collabEmpty").textContent = "This list is empty right now.";
  followList(profileId);
  $("#listTitle").textContent = `${prof?.name || "List"}'s list`;
  $("#listBday").classList.toggle("hidden", !prof.birthday);
  $("#listBday").textContent = prof.birthday ? `🎂 Birthday: ${fmtBirthday(prof.birthday)}` : "";

  // Managed lists you own: you can see everything, so say so instead of
  // promising the owner can't see it.
  const iManage = !!(prof && prof.ownerDevice === ME);
  $(".collab-note").classList.toggle("hidden", iManage);
  $("#ownerNote").classList.toggle("hidden", !iManage);

  const ensureCollabListener = (id) => {
    if (collabDocUnsubs[id]) return;
    collabDocUnsubs[id] = onSnapshot(doc(collabCol, id), (ds) => {
      collabData[id] = ds.exists() ? ds.data() : {};
      renderCollab();
    }, snapErr);
  };

  scoped.push(onSnapshot(query(itemsCol, where("profileId", "==", profileId)), (snap) => {
    ownerItemsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    ownerItemsCache.sort((a, b) => (a.priority || 999) - (b.priority || 999));
    autoRevertSales(ownerItemsCache);
    ownerItemsCache.forEach((it) => ensureCollabListener(it.id));
    renderCollab();
  }, snapErr));
  scoped.push(onSnapshot(query(ideasCol, where("profileId", "==", profileId)), (snap) => {
    ideaItemsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    ideaItemsCache.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    ideaItemsCache.forEach((it) => ensureCollabListener(it.id));
    renderCollab();
  }, snapErr));
}

$("#backToUsers").addEventListener("click", () => nav("#/others"));

function renderCollab() {
  const box = $("#collabItems");
  box.innerHTML = "";
  const total = ownerItemsCache.length + ideaItemsCache.length;
  $("#collabEmpty").classList.toggle("hidden", total > 0);
  if (ownerItemsCache.length > 1) {
    const who = profileName(listProfileId);
    box.appendChild(el("div", "rank-note", `⭐ Ranked by ${esc(who)} — <b>#1</b> is what ${esc(who)} wants most.`));
  }
  ownerItemsCache.forEach((it) => box.appendChild(renderCollabCard(it, false)));
  if (ideaItemsCache.length) {
    box.appendChild(el("div", "section-label", "💡 Ideas added by collaborators"));
    ideaItemsCache.forEach((it) => box.appendChild(renderCollabCard(it, true)));
  }
}

function renderCollabCard(it, isIdea) {
  const c = collabData[it.id] || {};
  const active = isActiveSale(it);
  const bought = !!c.bought;
  const card = el("div", "item" + (active ? " on-sale" : "") + (isIdea ? " idea" : ""));
  const inner = el("div", bought ? "bought-overlay" : "");

  inner.appendChild(itemTop(it, isIdea ? "💡" : (it.priority ?? "–"), active, isIdea ? "idea" : "priority"));
  if (isIdea) inner.appendChild(el("div", "idea-by", `Idea from ${esc(it.createdByName || "a collaborator")}`));

  // status pills
  const status = el("div", "status-bar");
  if (bought) status.appendChild(el("span", "pill pill-bought", `✓ Bought by ${esc(c.boughtBy?.name || "someone")}`));
  if (bought && c.boughtBy?.markedBy && c.boughtBy.markedBy !== c.boughtBy.name) {
    status.appendChild(el("span", "bought-by-sub", `marked by ${esc(c.boughtBy.markedBy)}`));
  }
  const splitters = Array.isArray(c.splitters) ? c.splitters : [];
  if (splitters.length) {
    const tot = splitters.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    status.appendChild(el("span", "pill pill-split", `🤝 ${splitters.length} splitting${tot > 0 ? " · " + money(tot) + " pledged" : ""}`));
  }
  if (status.children.length) inner.appendChild(status);

  // actions
  const actions = el("div", "item-controls");
  if (!bought) {
    const b = el("button", "btn btn-good btn-sm", "Mark as bought");
    b.addEventListener("click", () => markBought(it.id)); actions.appendChild(b);
  } else {
    const b = el("button", "btn btn-ghost btn-sm", "Undo bought");
    b.addEventListener("click", () => undoBought(it.id)); actions.appendChild(b);
  }
  const iSplit = splitters.find((x) => x.id === ME);
  if (!iSplit) {
    const b = el("button", "btn btn-ghost btn-sm", "🤝 I'll split this");
    b.addEventListener("click", () => addSplit(it.id)); actions.appendChild(b);
  } else {
    const b = el("button", "btn btn-danger btn-sm", "Cancel my split");
    b.addEventListener("click", () => removeSplit(it.id)); actions.appendChild(b);
  }
  if (isIdea && it.createdByDevice === ME) {
    const b = el("button", "btn btn-danger btn-sm", "Delete idea");
    b.addEventListener("click", () => deleteIdea(it.id)); actions.appendChild(b);
  }
  inner.appendChild(actions);

  if (splitters.length) {
    const sec = el("div", "collab-section");
    sec.appendChild(el("div", "note-who", "Splitting this gift:"));
    const list = el("div", "splitters");
    splitters.forEach((s) => list.appendChild(el("div", "splitter-row",
      `<span>${esc(s.name)}${s.id === ME ? " (you)" : ""}</span><span>${s.amount > 0 ? money(s.amount) : "—"}</span>`)));
    sec.appendChild(list);
    inner.appendChild(sec);
  }

  // notes thread
  const noteSec = el("div", "collab-section");
  noteSec.appendChild(el("div", "note-who", "💬 Notes with other collaborators:"));
  const thread = el("div", "thread");
  const notes = Array.isArray(c.notes) ? c.notes : [];
  if (!notes.length) thread.appendChild(el("div", "muted", `<span style="font-size:13px">No notes yet — say hi!</span>`));
  notes.forEach((n) => {
    const nn = el("div", "note" + (n.id === ME ? " mine" : ""));
    nn.appendChild(el("div", "note-who", esc(n.name) + (n.id === ME ? " (you)" : "")));
    nn.appendChild(el("div", "note-text", esc(n.text)));
    thread.appendChild(nn);
  });
  noteSec.appendChild(thread);
  const form = el("form", "note-form");
  const inp = el("input"); inp.type = "text"; inp.placeholder = "Write a note to collaborators..."; inp.maxLength = 300;
  const send = el("button", "btn btn-primary btn-sm", "Send"); send.type = "submit";
  form.appendChild(inp); form.appendChild(send);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = inp.value.trim(); if (!text) return;
    inp.value = ""; await addCollabNote(it.id, text);
  });
  noteSec.appendChild(form);
  inner.appendChild(noteSec);

  card.appendChild(inner);
  return card;
}

// add idea (collaborator)
$("#addIdeaBtn").addEventListener("click", () => $("#addIdeaForm").classList.toggle("hidden"));
$("#cancelIdeaBtn").addEventListener("click", () => { $("#addIdeaForm").classList.add("hidden"); $("#addIdeaForm").reset(); });
$("#addIdeaForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const desc = $("#i_desc").value.trim();
  if (!desc) { toast("Add a description"); return; }
  const priceStr = $("#i_price").value;
  await setDoc(doc(ideasCol), {
    profileId: listProfileId,
    createdByDevice: ME, createdByName: myName,
    link: fixLink($("#i_link").value), description: desc,
    price: priceStr === "" ? null : parseFloat(priceStr),
    notes: $("#i_notes").value.trim() || null,
    createdAtMs: Date.now(), createdAt: serverTimestamp()
  });
  $("#addIdeaForm").reset();
  $("#addIdeaForm").classList.add("hidden");
  toast("Idea added 💡");
  notify(listProfileId, "collab", `💡 New gift idea for ${listName(listProfileId)}`, `${myName} suggested “${desc}”`);
});
async function deleteIdea(id) {
  if (!await confirmModal("Delete this idea?", "Only you can remove an idea you added.")) return;
  await deleteDoc(doc(ideasCol, id));
  await deleteDoc(doc(collabCol, id)).catch(() => {});
  toast("Idea deleted");
}

// collab writes
async function ensureCollab(itemId) {
  const ref = doc(collabCol, itemId);
  const snap = await getDoc(ref);
  if (!snap.exists()) await setDoc(ref, { profileId: listProfileId, bought: false, boughtBy: null, splitters: [], notes: [] });
  return ref;
}
async function markBought(itemId) {
  const r = await openModal({
    title: "Mark as bought",
    hint: "Who bought it? This can be anyone — they don't need to use the app.",
    fields: [{ key: "who", label: "Bought by", value: myName, placeholder: "e.g. Grandma", required: true }],
    submit: "Mark as bought"
  });
  if (!r) return;
  const who = (r.who || "").trim() || myName;
  const ref = await ensureCollab(itemId);
  await updateDoc(ref, {
    bought: true,
    boughtBy: { id: ME, name: who, markedBy: myName }
  });
  toast("Marked as bought ✓");
  notify(listProfileId, "collab", `🎁 Gift claimed for ${listName(listProfileId)}`,
    `${who} bought “${itemTitle(itemId)}”`);
}
async function undoBought(itemId) {
  await updateDoc(doc(collabCol, itemId), { bought: false, boughtBy: null });
  toast("Undone");
}
async function addSplit(itemId) {
  const r = await openModal({
    title: "Split this gift",
    hint: "Optionally say how much you'd put in — leave it blank to just offer.",
    fields: [{ key: "amount", label: "Your share (optional)", type: "number", placeholder: "optional" }],
    submit: "Count me in"
  });
  if (!r) return;
  const amtStr = r.amount || "";
  const amount = amtStr.trim() === "" ? null : parseFloat(amtStr);
  if (amtStr.trim() !== "" && isNaN(amount)) { toast("That wasn't a number"); return; }
  const ref = await ensureCollab(itemId);
  const snap = await getDoc(ref);
  const splitters = (snap.data().splitters || []).filter((s) => s.id !== ME);
  splitters.push({ id: ME, name: myName, amount });
  await updateDoc(ref, { splitters });
  toast("You're in on the split 🤝");
  notify(listProfileId, "collab", `🤝 Split offer for ${listName(listProfileId)}`,
    `${myName} will split “${itemTitle(itemId)}”${amount ? ` (${money(amount)})` : ""}`);
}
async function removeSplit(itemId) {
  const ref = doc(collabCol, itemId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  await updateDoc(ref, { splitters: (snap.data().splitters || []).filter((s) => s.id !== ME) });
  toast("Split cancelled");
}
async function addCollabNote(itemId, text) {
  const ref = await ensureCollab(itemId);
  await updateDoc(ref, { notes: arrayUnion({ id: ME, name: myName, text, ts: Date.now() }) });
  notify(listProfileId, "collab", `💬 ${myName} on ${possessive(listName(listProfileId))} list`,
    `“${itemTitle(itemId)}”: ${text}`);
}
function itemTitle(itemId) {
  const it = ownerItemsCache.find((i) => i.id === itemId) || ideaItemsCache.find((i) => i.id === itemId);
  return it ? it.description : "a gift";
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
// 1. Must be installed to the home screen, with notifications on.
// 2. Then load the directory before the name gate, so a returning person whose
//    device id is new (a fresh install has its own storage) can be offered
//    their existing list instead of a duplicate.
initPwa({ deviceId: ME });
captureInvite();
await runSetupGates();
startProfilesListener();
startCountsListener();
if (myName) startApp();
else showGate();
