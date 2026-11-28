// ---------------------------------------------------------------------------
// Wishlist — collaborative gift wishlist app
// Firebase (Firestore) backend, no auth. Identity = a device id + a name.
// ---------------------------------------------------------------------------
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore, collection, doc, setDoc, getDoc, deleteDoc, updateDoc,
  onSnapshot, query, where, writeBatch, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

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

const usersCol = collection(db, "users");
const itemsCol = collection(db, "items");
const collabCol = collection(db, "collab");

// ---------------------------------------------------------------------------
// Identity (stored on the device)
// ---------------------------------------------------------------------------
function getDeviceId() {
  let id = localStorage.getItem("wl_device_id");
  if (!id) {
    id = "u_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem("wl_device_id", id);
  }
  return id;
}
const ME = getDeviceId();
let myName = localStorage.getItem("wl_name") || "";

// ---------------------------------------------------------------------------
// Tiny helpers
// ---------------------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Number(n || 0).toFixed(2);
const todayStr = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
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

// A sale whose deadline has passed is no longer a sale.
function saleExpired(item) {
  return item.onSale && item.saleDeadline && todayStr() > item.saleDeadline;
}
// Effective price to show / use right now.
function effectivePrice(item) {
  if (item.onSale && !saleExpired(item) && item.salePrice != null) return Number(item.salePrice);
  return Number(item.price || 0);
}
function isActiveSale(item) {
  return !!(item.onSale && !saleExpired(item) && item.salePrice != null);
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
function saveName(name) {
  myName = name.trim();
  localStorage.setItem("wl_name", myName);
  // Fire-and-forget: don't block the UI (or trap the user at the gate) on the write.
  setDoc(doc(usersCol, ME), { name: myName, updatedAt: serverTimestamp() }, { merge: true })
    .catch((err) => console.warn("Could not save name to Firestore:", err));
}
$("#nameForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#nameInput").value.trim();
  if (!v) return;
  saveName(v);
  startApp();
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
const views = ["homeView", "mineView", "othersView", "listView"];
function show(view) {
  views.forEach((v) => $("#" + v).classList.toggle("hidden", v !== view));
  window.scrollTo(0, 0);
}
function goHome() {
  stopCollabListeners();
  stopUsersListener();
  show("homeView");
}
$("#homeBtn").addEventListener("click", goHome);
document.querySelectorAll("[data-nav]").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.nav === "mine") openMine();
    else openOthers();
  }));
$("#changeNameBtn").addEventListener("click", showGate);

function startApp() {
  $("#nameGate").classList.add("hidden");
  $("#app").classList.remove("hidden");
  $("#whoami").textContent = myName;
  $("#homeName").textContent = myName;
  // keep the users directory fresh with our name
  saveName(myName);
  goHome();
}

// ===========================================================================
// MY WISHLIST
// ===========================================================================
let myItemsUnsub = null;
let myItemsCache = [];

function openMine() {
  stopCollabListeners();
  stopUsersListener();
  show("mineView");
  if (myItemsUnsub) return; // already listening
  const q = query(itemsCol, where("ownerId", "==", ME));
  myItemsUnsub = onSnapshot(q, (snap) => {
    myItemsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    myItemsCache.sort((a, b) => (a.priority || 999) - (b.priority || 999));
    autoRevertSales(myItemsCache);
    renderMine();
  });
}

// If any sale deadline has passed, persist onSale=false so it reverts for good.
function autoRevertSales(list) {
  list.forEach((it) => {
    if (saleExpired(it)) {
      updateDoc(doc(itemsCol, it.id), { onSale: false }).catch(() => {});
      it.onSale = false; // reflect locally right away
    }
  });
}

function renderMine() {
  const box = $("#myItems");
  box.innerHTML = "";
  $("#myEmpty").classList.toggle("hidden", myItemsCache.length > 0);
  myItemsCache.forEach((it) => box.appendChild(renderMyItem(it)));
}

function renderMyItem(it) {
  const active = isActiveSale(it);
  const card = el("div", "item" + (active ? " on-sale" : ""));

  const top = el("div", "item-top");
  top.appendChild(el("div", "prio-badge", esc(it.priority ?? "–")));

  const body = el("div", "item-body");
  const descText = esc(it.description || "Untitled");
  body.appendChild(el("div", "item-desc",
    it.link ? `<a href="${esc(it.link)}" target="_blank" rel="noopener">${descText}</a>` : descText));

  const priceLine = el("div", "price-line");
  if (active) {
    priceLine.appendChild(el("span", "sale-tag", "On sale"));
    priceLine.appendChild(el("span", "price", money(it.salePrice)));
    priceLine.appendChild(el("span", "price-old", money(it.price)));
  } else {
    priceLine.appendChild(el("span", "price", money(it.price)));
  }
  body.appendChild(priceLine);
  if (active && it.saleDeadline) {
    body.appendChild(el("div", "deadline", `⏰ Sale ends ${it.saleDeadline} (reverts to ${money(it.price)})`));
  }
  if (it.link) {
    body.appendChild(el("div", "item-link", `<a href="${esc(it.link)}" target="_blank" rel="noopener">${esc(it.link)}</a>`));
  }
  if (it.notes) body.appendChild(el("div", "item-notes", "📝 " + esc(it.notes)));

  top.appendChild(body);
  card.appendChild(top);

  // --- Controls ---
  const controls = el("div", "item-controls");

  // priority editor
  const prioWrap = el("label", "prio-edit", "Priority:");
  const prioInput = el("input");
  prioInput.type = "number"; prioInput.min = "1"; prioInput.value = it.priority ?? "";
  prioInput.addEventListener("change", () => setPriority(it.id, parseInt(prioInput.value, 10)));
  prioWrap.appendChild(prioInput);
  controls.appendChild(prioWrap);

  const editBtn = el("button", "btn btn-ghost btn-sm", "Edit");
  editBtn.addEventListener("click", () => openEdit(it));
  controls.appendChild(editBtn);

  const delBtn = el("button", "btn btn-danger btn-sm", "Delete");
  delBtn.addEventListener("click", () => deleteItem(it));
  controls.appendChild(delBtn);

  card.appendChild(controls);

  // --- Sale fields ---
  const sale = el("div", "sale-fields");
  const checkLbl = el("label", "check-row");
  const chk = el("input");
  chk.type = "checkbox";
  chk.checked = !!it.onSale && !saleExpired(it);
  checkLbl.appendChild(chk);
  checkLbl.appendChild(document.createTextNode(" This item is currently on sale (e.g. Black Friday)"));
  sale.appendChild(checkLbl);

  const saleInputs = el("div", "inline-row");
  const spWrap = el("div", "field"); spWrap.innerHTML = "<label>Sale price</label>";
  const sp = el("input"); sp.type = "number"; sp.min = "0"; sp.step = "0.01";
  sp.value = it.salePrice ?? ""; sp.placeholder = "0.00";
  spWrap.appendChild(sp);
  const ddWrap = el("div", "field"); ddWrap.innerHTML = "<label>Sale deadline (optional)</label>";
  const dd = el("input"); dd.type = "date"; dd.value = it.saleDeadline || "";
  ddWrap.appendChild(dd);
  saleInputs.appendChild(spWrap);
  saleInputs.appendChild(ddWrap);
  sale.appendChild(saleInputs);

  const saveSale = el("button", "btn btn-primary btn-sm", "Save sale");
  saveSale.style.marginTop = "10px";
  sale.appendChild(saveSale);

  function syncSaleVisibility() { saleInputs.style.display = chk.checked ? "grid" : "none"; saveSale.style.display = chk.checked ? "inline-block" : "none"; }
  syncSaleVisibility();
  chk.addEventListener("change", async () => {
    syncSaleVisibility();
    if (!chk.checked) {
      await updateDoc(doc(itemsCol, it.id), { onSale: false });
      toast("Sale removed");
    }
  });
  saveSale.addEventListener("click", async () => {
    const priceVal = parseFloat(sp.value);
    if (isNaN(priceVal)) { toast("Enter a sale price"); return; }
    const deadline = dd.value || null;
    if (deadline && deadline < todayStr()) { toast("Deadline can't be in the past"); return; }
    await updateDoc(doc(itemsCol, it.id), {
      onSale: true, salePrice: priceVal, saleDeadline: deadline
    });
    toast("Sale saved ✓");
  });

  card.appendChild(sale);
  return card;
}

// Add item form
$("#addItemBtn").addEventListener("click", () => $("#addItemForm").classList.toggle("hidden"));
$("#cancelAddBtn").addEventListener("click", () => { $("#addItemForm").classList.add("hidden"); $("#addItemForm").reset(); });

$("#addItemForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const desc = $("#f_desc").value.trim();
  const price = parseFloat($("#f_price").value);
  if (!desc || isNaN(price)) { toast("Description and price are required"); return; }
  let link = $("#f_link").value.trim();
  if (link && !/^https?:\/\//i.test(link)) link = "https://" + link;
  const notes = $("#f_notes").value.trim();
  let priority = parseInt($("#f_priority").value, 10);

  const newRef = doc(itemsCol);
  const base = {
    ownerId: ME, ownerName: myName,
    link: link || null, description: desc, price,
    onSale: false, salePrice: null, saleDeadline: null,
    notes: notes || null, createdAt: serverTimestamp()
  };

  if (!priority || priority < 1) {
    // default: bottom of the list
    const maxP = myItemsCache.reduce((m, i) => Math.max(m, i.priority || 0), 0);
    base.priority = maxP + 1;
    await setDoc(newRef, base);
  } else {
    base.priority = priority; // placeholder; insertAtPriority will reindex
    await insertAtPriority(newRef, base, priority);
  }

  $("#addItemForm").reset();
  $("#addItemForm").classList.add("hidden");
  toast("Added ✓");
});

// Insert a brand-new item at a chosen priority, bumping everything at/after it down.
async function insertAtPriority(newRef, data, priority) {
  const ordered = [...myItemsCache].sort((a, b) => (a.priority || 999) - (b.priority || 999));
  const clamped = Math.min(Math.max(priority, 1), ordered.length + 1);
  ordered.splice(clamped - 1, 0, { id: newRef.id, _new: true, ...data });

  const batch = writeBatch(db);
  ordered.forEach((it, idx) => {
    const p = idx + 1;
    if (it._new) {
      batch.set(newRef, { ...data, priority: p });
    } else if (it.priority !== p) {
      batch.update(doc(itemsCol, it.id), { priority: p });
    }
  });
  await batch.commit();
}

// Re-rank an existing item to a new priority (bumps others down/up accordingly).
async function setPriority(itemId, priority) {
  if (!priority || priority < 1) { toast("Enter a number 1 or higher"); return; }
  const ordered = [...myItemsCache].sort((a, b) => (a.priority || 999) - (b.priority || 999));
  const idx = ordered.findIndex((i) => i.id === itemId);
  if (idx === -1) return;
  const [moved] = ordered.splice(idx, 1);
  const clamped = Math.min(Math.max(priority, 1), ordered.length + 1);
  ordered.splice(clamped - 1, 0, moved);

  const batch = writeBatch(db);
  ordered.forEach((it, i) => {
    const p = i + 1;
    if (it.priority !== p) batch.update(doc(itemsCol, it.id), { priority: p });
  });
  await batch.commit();
  toast("Reordered ✓");
}

async function deleteItem(it) {
  if (!confirm(`Delete "${it.description}"? This can't be undone.`)) return;
  await deleteDoc(doc(itemsCol, it.id));
  await deleteDoc(doc(collabCol, it.id)).catch(() => {});
  // re-pack priorities
  const remaining = myItemsCache.filter((i) => i.id !== it.id)
    .sort((a, b) => (a.priority || 999) - (b.priority || 999));
  const batch = writeBatch(db);
  remaining.forEach((r, i) => { if (r.priority !== i + 1) batch.update(doc(itemsCol, r.id), { priority: i + 1 }); });
  await batch.commit().catch(() => {});
  toast("Deleted");
}

// Simple edit via prompts (link / description / price / notes)
async function openEdit(it) {
  const desc = prompt("Description:", it.description || "");
  if (desc === null) return;
  const priceStr = prompt("Current price:", it.price ?? "");
  if (priceStr === null) return;
  const price = parseFloat(priceStr);
  if (isNaN(price)) { toast("Invalid price"); return; }
  let link = prompt("Link (optional):", it.link || "");
  if (link === null) return;
  link = link.trim();
  if (link && !/^https?:\/\//i.test(link)) link = "https://" + link;
  const notes = prompt("Notes (optional):", it.notes || "");
  if (notes === null) return;
  await updateDoc(doc(itemsCol, it.id), {
    description: desc.trim() || it.description,
    price, link: link || null, notes: notes.trim() || null
  });
  toast("Saved ✓");
}

// ===========================================================================
// OTHERS' LISTS
// ===========================================================================
let usersUnsub = null;
function stopUsersListener() { if (usersUnsub) { usersUnsub(); usersUnsub = null; } }

function openOthers() {
  stopCollabListeners();
  show("othersView");
  const box = $("#userList");
  if (usersUnsub) return;
  usersUnsub = onSnapshot(usersCol, async (snap) => {
    const others = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => u.id !== ME && u.name);
    box.innerHTML = "";
    $("#usersEmpty").classList.toggle("hidden", others.length > 0);
    others.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    for (const u of others) {
      const row = el("button", "user-row");
      const av = el("div", "avatar", esc((u.name || "?")[0].toUpperCase()));
      av.style.background = avatarColor(u.id);
      row.appendChild(av);
      const meta = el("div", "user-meta");
      meta.appendChild(el("div", "user-name", esc(u.name)));
      meta.appendChild(el("div", "user-count", "View & collaborate →"));
      row.appendChild(meta);
      row.appendChild(el("div", "chev", "›"));
      row.addEventListener("click", () => openList(u));
      box.appendChild(row);
    }
  });
}

// --- A specific person's list, with collaboration ---
let collabItemsUnsub = null;
let collabDocUnsubs = {};      // itemId -> unsub
let collabData = {};           // itemId -> collab doc
let collabItemsCache = [];
let currentOwner = null;

function stopCollabListeners() {
  if (collabItemsUnsub) { collabItemsUnsub(); collabItemsUnsub = null; }
  Object.values(collabDocUnsubs).forEach((u) => u());
  collabDocUnsubs = {};
  collabData = {};
  collabItemsCache = [];
  currentOwner = null;
}

$("#backToUsers").addEventListener("click", () => { stopCollabListeners(); openOthers(); });

function openList(owner) {
  stopCollabListeners();
  stopUsersListener();
  currentOwner = owner;
  show("listView");
  $("#listTitle").textContent = `${owner.name}'s list`;
  const q = query(itemsCol, where("ownerId", "==", owner.id));
  collabItemsUnsub = onSnapshot(q, (snap) => {
    collabItemsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    collabItemsCache.sort((a, b) => (a.priority || 999) - (b.priority || 999));
    autoRevertSales(collabItemsCache);
    // make sure we have a collab listener per item
    collabItemsCache.forEach((it) => {
      if (!collabDocUnsubs[it.id]) {
        collabDocUnsubs[it.id] = onSnapshot(doc(collabCol, it.id), (ds) => {
          collabData[it.id] = ds.exists() ? ds.data() : {};
          renderCollab();
        });
      }
    });
    renderCollab();
  });
}

function renderCollab() {
  const box = $("#collabItems");
  box.innerHTML = "";
  $("#collabEmpty").classList.toggle("hidden", collabItemsCache.length > 0);
  collabItemsCache.forEach((it) => box.appendChild(renderCollabItem(it)));
}

function renderCollabItem(it) {
  const c = collabData[it.id] || {};
  const active = isActiveSale(it);
  const bought = !!c.bought;

  const card = el("div", "item" + (active ? " on-sale" : ""));
  const inner = el("div", bought ? "bought-overlay" : "");

  const top = el("div", "item-top");
  top.appendChild(el("div", "prio-badge", esc(it.priority ?? "–")));
  const body = el("div", "item-body");
  const descText = esc(it.description || "Untitled");
  body.appendChild(el("div", "item-desc",
    it.link ? `<a href="${esc(it.link)}" target="_blank" rel="noopener">${descText}</a>` : descText));

  const priceLine = el("div", "price-line");
  if (active) {
    priceLine.appendChild(el("span", "sale-tag", "On sale"));
    priceLine.appendChild(el("span", "price", money(it.salePrice)));
    priceLine.appendChild(el("span", "price-old", money(it.price)));
  } else {
    priceLine.appendChild(el("span", "price", money(it.price)));
  }
  body.appendChild(priceLine);
  if (active && it.saleDeadline) body.appendChild(el("div", "deadline", `⏰ Sale ends ${it.saleDeadline}`));
  if (it.link) body.appendChild(el("div", "item-link", `<a href="${esc(it.link)}" target="_blank" rel="noopener">${esc(it.link)}</a>`));
  if (it.notes) body.appendChild(el("div", "item-notes", "📝 " + esc(it.notes)));
  top.appendChild(body);
  inner.appendChild(top);

  // --- status pills ---
  const status = el("div", "status-bar");
  if (bought) status.appendChild(el("span", "pill pill-bought", `✓ Bought by ${esc(c.boughtBy?.name || "someone")}`));
  const splitters = Array.isArray(c.splitters) ? c.splitters : [];
  if (splitters.length) {
    const total = splitters.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    status.appendChild(el("span", "pill pill-split",
      `🤝 ${splitters.length} splitting${total > 0 ? " · " + money(total) + " pledged" : ""}`));
  }
  if (status.children.length) inner.appendChild(status);

  // --- actions ---
  const actions = el("div", "item-controls");
  const iSplit = splitters.find((x) => x.id === ME);

  if (!bought) {
    const buyBtn = el("button", "btn btn-good btn-sm", "Mark as bought");
    buyBtn.addEventListener("click", () => markBought(it.id));
    actions.appendChild(buyBtn);
  } else {
    const undoBuy = el("button", "btn btn-ghost btn-sm", "Undo bought");
    undoBuy.addEventListener("click", () => undoBought(it.id));
    actions.appendChild(undoBuy);
  }

  if (!iSplit) {
    const splitBtn = el("button", "btn btn-ghost btn-sm", "🤝 I'll split this");
    splitBtn.addEventListener("click", () => addSplit(it.id));
    actions.appendChild(splitBtn);
  } else {
    const undoSplit = el("button", "btn btn-danger btn-sm", "Cancel my split");
    undoSplit.addEventListener("click", () => removeSplit(it.id));
    actions.appendChild(undoSplit);
  }
  inner.appendChild(actions);

  // --- splitters detail ---
  if (splitters.length) {
    const sec = el("div", "collab-section");
    sec.appendChild(el("div", "note-who", "Splitting this gift:"));
    const list = el("div", "splitters");
    splitters.forEach((s) => {
      list.appendChild(el("div", "splitter-row",
        `<span>${esc(s.name)}${s.id === ME ? " (you)" : ""}</span><span>${s.amount > 0 ? money(s.amount) : "—"}</span>`));
    });
    sec.appendChild(list);
    inner.appendChild(sec);
  }

  // --- notes thread between collaborators ---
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
  const send = el("button", "btn btn-primary btn-sm", "Send");
  send.type = "submit";
  form.appendChild(inp); form.appendChild(send);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    if (!text) return;
    inp.value = "";
    await addCollabNote(it.id, text);
  });
  noteSec.appendChild(form);
  inner.appendChild(noteSec);

  card.appendChild(inner);
  return card;
}

// --- collab writes ---
async function ensureCollab(itemId) {
  const ref = doc(collabCol, itemId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, { ownerId: currentOwner?.id || null, bought: false, boughtBy: null, splitters: [], notes: [] });
  }
  return ref;
}

async function markBought(itemId) {
  const ref = await ensureCollab(itemId);
  await updateDoc(ref, { bought: true, boughtBy: { id: ME, name: myName } });
  toast("Marked as bought ✓");
}
async function undoBought(itemId) {
  await updateDoc(doc(collabCol, itemId), { bought: false, boughtBy: null });
  toast("Undone");
}

async function addSplit(itemId) {
  const amtStr = prompt("How much would you put in? (optional — leave blank to just offer)", "");
  if (amtStr === null) return; // cancelled
  const amount = amtStr.trim() === "" ? null : parseFloat(amtStr);
  if (amtStr.trim() !== "" && isNaN(amount)) { toast("That wasn't a number"); return; }
  const ref = await ensureCollab(itemId);
  const snap = await getDoc(ref);
  const splitters = (snap.data().splitters || []).filter((s) => s.id !== ME);
  splitters.push({ id: ME, name: myName, amount: amount });
  await updateDoc(ref, { splitters });
  toast("You're in on the split 🤝");
}
async function removeSplit(itemId) {
  const ref = doc(collabCol, itemId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const splitters = (snap.data().splitters || []).filter((s) => s.id !== ME);
  await updateDoc(ref, { splitters });
  toast("Split cancelled");
}

async function addCollabNote(itemId, text) {
  const ref = await ensureCollab(itemId);
  await updateDoc(ref, {
    notes: arrayUnion({ id: ME, name: myName, text, ts: Date.now() })
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
if (myName) startApp();
else showGate();
