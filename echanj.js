/* echanj.js - Jesyon Demann Echanj Minit (Admin) Pou Echanj Plus */

import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  update,
  push,
  remove,
  runTransaction,
  get,
  goOnline,
  goOffline
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import {
  sendAdminPendingAlert,
  sendCustomerStatusEmail
} from "./admin-notify.js";

const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const DEFAULT_PUSH_ENDPOINT = "/.netlify/functions/send-push";

function resolveApp() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  if (g.__ECHANJ_ADMIN_APP__) return g.__ECHANJ_ADMIN_APP__;
  if (g.__ECHANJ_FIREBASE_APP__) {
    g.__ECHANJ_ADMIN_APP__ = g.__ECHANJ_FIREBASE_APP__;
    return g.__ECHANJ_ADMIN_APP__;
  }
  const app = getApps().length ? getApp() : initializeApp(g.__ECHANJ_FIREBASE_CONFIG__ || {});
  g.__ECHANJ_ADMIN_APP__ = app;
  return app;
}

function resolveDb(app) {
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  if (g.__ECHANJ_ADMIN_RTDB__) return g.__ECHANJ_ADMIN_RTDB__;
  if (g.__ECHANJ_RTDB__) {
    g.__ECHANJ_ADMIN_RTDB__ = g.__ECHANJ_RTDB__;
    return g.__ECHANJ_ADMIN_RTDB__;
  }
  const url = String(g.__ECHANJ_RTDB_URL__ || app?.options?.databaseURL || DEFAULT_RTDB_URL)
    .trim()
    .replace(/\/+$/, "");
  const db = /^https?:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(url)
    ? getDatabase(app, url)
    : getDatabase(app);
  g.__ECHANJ_ADMIN_RTDB__ = db;
  return db;
}

const app = resolveApp();
const auth = getAuth(app);
const rtdb = resolveDb(app);

const g = typeof globalThis !== "undefined" ? globalThis : window;
g.__ECHANJ_ADMIN_AUTH__ = auth;

let allMinuteRequests = [];
let usersMap = {};
let systemNumbers = { digicel: "", natcom: "" };
let selectedUserUid = null;
let currentFilter = "all"; // "all" | "pending" | "rejected" | "approved"
let currentSearch = "";
let busyId = null;
let pendingRejectId = null;
let isInitialized = false;
let isDataListening = false;
let isRtdbConnected = true;
let transactionsInitialLoaded = false;
let unsubs = [];

function formatHtg(val) {
  const num = Number(val) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} HTG`;
}

function getTimestampMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return ts;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function formatDate(ts) {
  const ms = getTimestampMs(ts);
  if (!ms) return "--";
  const d = new Date(ms);
  return `${d.toLocaleDateString("fr-FR")} ${d.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

function normalizeStatus(status) {
  const s = String(status || "pending").toLowerCase().trim();
  if (s === "approved" || s === "valide" || s === "validated" || s === "approuvé" || s === "approuve") {
    return "approved";
  }
  if (s === "rejected" || s === "rejete" || s === "rejeté" || s === "failed" || s === "echwe") {
    return "rejected";
  }
  return "pending";
}

function getStatusBadge(status) {
  const st = normalizeStatus(status);
  if (st === "approved") return { text: "Apwouve", cls: "status-approved" };
  if (st === "rejected") return { text: "Rejte", cls: "status-rejected" };
  return { text: "An atant", cls: "status-pending" };
}

function isMinuteExchange(tx = {}) {
  const type = String(tx.type || tx.kind || tx.category || "").toLowerCase();
  const rezo = String(tx.rezo || tx.network || tx.methodKey || "").toLowerCase();
  if (type.includes("withdraw") || type.includes("retre") || type.includes("retrè")) return false;
  if (type.includes("minute") || type.includes("minit") || type.includes("airtime") || type.includes("echanj")) {
    return true;
  }
  return rezo === "digicel" || rezo === "natcom";
}

function getUserName(uid, fallbackPhone = "") {
  const u = usersMap[uid] || {};
  return u.fullName || u.name || u.displayName || u.phone || fallbackPhone || `UID: ${uid || "--"}`;
}

function getSystemNumberForTx(tx) {
  const rezo = String(tx.rezo || tx.network || "").toLowerCase();
  if (tx.systemPhone) return tx.systemPhone;
  if (rezo.includes("digicel")) return systemNumbers.digicel || "--";
  if (rezo.includes("natcom")) return systemNumbers.natcom || "--";
  return "--";
}

function renderConnectionBanner() {
  let banner = document.getElementById("admin-rtdb-conn-banner");
  if (!banner) {
    const target =
      document.getElementById("admin-minit-users-view")?.parentElement ||
      document.body;
    banner = document.createElement("div");
    banner.id = "admin-rtdb-conn-banner";
    banner.style.cssText = [
      "display:none",
      "margin:0 0 12px",
      "padding:10px 14px",
      "border-radius:10px",
      "font-size:0.88rem",
      "font-weight:600",
      "background:rgba(245,158,11,0.16)",
      "border:1px solid rgba(245,158,11,0.45)",
      "color:#fde68a"
    ].join(";");
    target.prepend(banner);
  }

  if (!navigator.onLine || !isRtdbConnected) {
    banner.textContent = !navigator.onLine
      ? "Pa gen koneksyon entènèt kounye a. Done admin yo ap re-senkronize otomatikman."
      : "Rekoneksyon ak baz done Firebase an kou...";
    banner.style.display = "block";
  } else {
    banner.style.display = "none";
  }
}

function updateStats(usersCount) {
  const pending = allMinuteRequests.filter((t) => normalizeStatus(t.status) === "pending");
  const pendingNet = pending.reduce((sum, t) => sum + (Number(t.netAmount ?? t.amount) || 0), 0);

  const elUsers = document.getElementById("admin-minit-count-users");
  const elPending = document.getElementById("admin-minit-count-pending");
  const elNet = document.getElementById("admin-minit-pending-net");

  if (elUsers) elUsers.textContent = String(usersCount);
  if (elPending) elPending.textContent = String(pending.length);
  if (elNet) elNet.textContent = formatHtg(pendingNet);
}

function buildUsersSummary() {
  const map = new Map();
  const q = currentSearch.trim().toLowerCase();

  for (const tx of allMinuteRequests) {
    const uid = tx.uid || "unknown";
    if (!map.has(uid)) {
      map.set(uid, {
        uid,
        name: getUserName(uid, tx.userPhone || tx.phone),
        phone: usersMap[uid]?.phone || tx.userPhone || tx.phone || "--",
        total: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
        pendingNet: 0,
        lastMs: 0,
        items: []
      });
    }

    const entry = map.get(uid);
    const st = normalizeStatus(tx.status);
    entry.total += 1;
    if (st === "pending") {
      entry.pending += 1;
      entry.pendingNet += Number(tx.netAmount ?? tx.amount) || 0;
    } else if (st === "approved") {
      entry.approved += 1;
    } else {
      entry.rejected += 1;
    }

    const ms = getTimestampMs(tx.createdAt);
    if (ms > entry.lastMs) entry.lastMs = ms;
    entry.items.push(tx);
  }

  return Array.from(map.values())
    .filter((u) => {
      if (!q) return true;
      const sysPhones = u.items.map((t) => getSystemNumberForTx(t));
      const hay = [
        u.uid,
        u.name,
        u.phone,
        ...sysPhones,
        ...u.items.flatMap((t) => [t.id, t.rezo, t.userPhone, t.phone, t.ussdSent, t.amount, t.status])
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => {
      if (a.pending > 0 && b.pending === 0) return -1;
      if (b.pending > 0 && a.pending === 0) return 1;
      return b.lastMs - a.lastMs;
    });
}

function renderUsersView(usersList) {
  const usersView = document.getElementById("admin-minit-users-view");
  const detailView = document.getElementById("admin-minit-user-detail-view");
  if (!usersView || !detailView) return;

  usersView.classList.remove("hidden");
  detailView.classList.add("hidden");

  if (!usersList.length) {
    usersView.innerHTML = `<div class="admin-empty-state">Pa gen okenn demann echanj minit pou kounye a.</div>`;
    return;
  }

  usersView.innerHTML = usersList
    .map((u) => `
      <button type="button" class="admin-user-row-card ${u.pending > 0 ? "has-pending" : ""}" data-open-minit-user="${u.uid}">
        <div class="admin-user-row-main">
          <div class="admin-user-name">
            <i class="fas fa-user-circle"></i>
            <span>${u.name}</span>
          </div>
          <div class="admin-user-sub">Tel: ${u.phone} • UID: ${u.uid}</div>
          <div class="admin-user-meta-chips">
            <span class="chip-total">Total: ${u.total}</span>
            <span class="chip-pending">An atant: ${u.pending}</span>
            <span class="chip-approved">Apwouve: ${u.approved}</span>
            <span class="chip-rejected">Rejte: ${u.rejected}</span>
          </div>
        </div>
        <div class="admin-user-row-right">
          ${u.pendingNet > 0 ? `<div class="admin-user-pending-amt">${formatHtg(u.pendingNet)}</div>` : ""}
          <span class="admin-open-user-link">Ouvri demann <i class="fas fa-chevron-right"></i></span>
        </div>
      </button>
    `)
    .join("");
}

function renderUserDetailView() {
  const usersView = document.getElementById("admin-minit-users-view");
  const detailView = document.getElementById("admin-minit-user-detail-view");
  const banner = document.getElementById("admin-selected-user-banner");
  const listEl = document.getElementById("admin-echanj-minit-list");
  if (!usersView || !detailView || !listEl) return;

  usersView.classList.add("hidden");
  detailView.classList.remove("hidden");

  const q = currentSearch.trim().toLowerCase();
  const userItems = allMinuteRequests.filter((tx) => {
    if ((tx.uid || "unknown") !== selectedUserUid) return false;
    const st = normalizeStatus(tx.status);
    if (currentFilter !== "all" && st !== currentFilter) return false;
    if (!q) return true;
    const hay = [tx.id, tx.rezo, tx.userPhone, tx.phone, getSystemNumberForTx(tx), tx.ussdSent, tx.amount, tx.rejectReason]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  if (banner) {
    banner.innerHTML = `
      <div>
        <strong>${getUserName(selectedUserUid)}</strong>
        <div class="admin-user-sub">UID: ${selectedUserUid}</div>
      </div>
      <span class="admin-user-tx-badge">${userItems.length} demann</span>
    `;
  }

  if (!userItems.length) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn demann pou filtè sa a.</div>`;
    return;
  }

  listEl.innerHTML = userItems
    .map((tx) => {
      const badge = getStatusBadge(tx.status);
      const isPending = badge.cls === "status-pending";
      const busy = busyId === tx.id;
      const senderPhone = tx.userPhone || tx.phone || "--";
      const sysPhone = getSystemNumberForTx(tx);

      return `
        <div class="admin-tx-card ${badge.cls}">
          <div class="admin-tx-top">
            <div>
              <strong>${String(tx.rezo || tx.type || "MINIT").toUpperCase()}</strong> • <span>${formatDate(tx.createdAt)}</span>
              <div class="admin-tx-id">ID: ${tx.id}</div>
            </div>
            <span class="admin-tx-badge ${badge.cls}">${badge.text}</span>
          </div>

          <div class="admin-tx-body">
            <div><span>Montan:</span> <strong>${formatHtg(tx.amount)}</strong></div>
            <div><span>Nèt pou kliyan:</span> <strong class="highlight-green">${formatHtg(tx.netAmount ?? tx.amount)}</strong></div>
            <div><span>Frè:</span> <strong>${tx.feePercent ?? "--"}% (${formatHtg(tx.feeAmount ?? 0)})</strong></div>
            <div><span>Voye minit:</span> <strong>${senderPhone}</strong></div>
            <div><span>Sistèm:</span> <strong>${sysPhone}</strong></div>
            ${tx.ussdSent ? `<div><span>USSD:</span> <code>${tx.ussdSent}</code></div>` : ""}
            ${tx.rejectReason ? `<div class="reject-note"><span>Rezon rejè:</span> <strong>${tx.rejectReason}</strong></div>` : ""}
          </div>

          <div class="admin-tx-actions">
            ${
              isPending
                ? `
                  <button type="button" class="btn-approve-minit" data-minit-action="approve" data-id="${tx.id}" ${busy ? "disabled" : ""}>
                    ${busy ? "N ap trete..." : "Apwouve"}
                  </button>
                  <button type="button" class="btn-reject-minit" data-minit-action="reject" data-id="${tx.id}" ${busy ? "disabled" : ""}>
                    Rejte
                  </button>
                `
                : ""
            }
            <button type="button" class="btn-delete-minit" data-minit-action="delete" data-id="${tx.id}" ${busy ? "disabled" : ""}>
              Efase
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderEchanjView() {
  const usersList = buildUsersSummary();
  updateStats(usersList.length);
  renderConnectionBanner();

  document.querySelectorAll("[data-minit-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.minitFilter === currentFilter);
  });

  if (selectedUserUid) {
    renderUserDetailView();
  } else {
    renderUsersView(usersList);
  }
}

async function sendApprovalPushNotification({ uid, title, message, txId, category = "echanj" }) {
  if (!uid) return;
  const endpoint = String(
    g.__ECHANJ_PUSH_ENDPOINT__ ||
    window?.EP_PUSH_ENDPOINT ||
    DEFAULT_PUSH_ENDPOINT
  ).trim();
  const headers = { "Content-Type": "application/json" };
  const secret = g.__ECHANJ_PUSH_WEBHOOK_SECRET__ || window?.EP_PUSH_WEBHOOK_SECRET__ || "";
  if (secret) {
    headers["x-webhook-secret"] = String(secret);
  }

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        uid: String(uid),
        title,
        message,
        txId: String(txId || ""),
        category,
        tabCategory: category
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn("[echanj] Repons push OneSignal:", res.status, errText);
    }
  } catch (err) {
    console.warn("[echanj] Pa t ka voye push OneSignal:", err);
  }
}

async function writeExchangeNotification({ uid, id, status, txData, reason = "" }) {
  if (!uid) return;
  const rezo = String(txData?.rezo || txData?.type || "MINIT").toUpperCase();
  const netText = formatHtg(txData?.netAmount ?? txData?.amount ?? 0);
  const isApproved = status === "approved";
  const title = isApproved ? "Echanj Apwouve" : "Echanj Rejte";
  const message = isApproved
    ? `${rezo} (${netText}) — ID #${id} apwouve epi kredite.`
    : `${rezo} (${netText}) — ID #${id} rejte${reason ? `: ${reason}` : "."}`;

  try {
    await push(ref(rtdb, "notifications"), {
      userId: String(uid),
      txId: String(id || ""),
      type: "exchange",
      tabCategory: "echanj",
      status,
      title,
      message,
      read: false,
      targetSection: "paj-istorik",
      createdAt: Date.now()
    });
  } catch (err) {
    console.warn("[echanj] Pa t ka ekri notifikasyon RTDB:", err);
  }

  await sendApprovalPushNotification({
    uid,
    title,
    message,
    txId: id,
    category: "echanj"
  });
}

async function approveRequest(id) {
  busyId = id;
  renderEchanjView();
  try {
    const tx = allMinuteRequests.find((t) => t.id === id);
    if (!tx) throw new Error("Demann lan pa jwenn.");

    const txRef = ref(rtdb, `transactions/${id}`);
    const txSnap = await get(txRef);
    const txData = txSnap.exists() ? txSnap.val() : tx;

    const uid = txData?.uid || tx.uid;
    const netCredit = Number(txData?.netAmount ?? txData?.amount ?? tx.netAmount ?? tx.amount) || 0;
    const now = Date.now();
    const adminUid = auth.currentUser?.uid || "admin";

    const updates = {
      status: "approved",
      state: "approved",
      approvedAt: now,
      approvedBy: adminUid
    };

    if (!txData?.balanceCredited && uid && netCredit > 0) {
      const balRef = ref(rtdb, `users/${uid}/balance`);
      const txResult = await runTransaction(balRef, (curr) => (Number(curr) || 0) + netCredit);
      if (txResult.committed) {
        updates.balanceCredited = true;
        updates.creditedAmount = netCredit;
        updates.creditedAt = now;
      }
    }

    await update(txRef, updates);

    if (uid) {
      const userTxRef = ref(rtdb, `users/${uid}/transactions/${id}`);
      const userTxSnap = await get(userTxRef);
      if (userTxSnap.exists()) {
        await update(userTxRef, updates);
      }
    }

    await writeExchangeNotification({
      uid,
      id,
      status: "approved",
      txData
    });

    await sendCustomerStatusEmail({
      rtdb,
      source: "transactions",
      tx: { id, ...txData },
      newStatus: "approved",
      customerName: getUserName(uid, txData.userPhone || txData.phone),
      usersMap
    });
  } catch (err) {
    alert("Pa t kapab apwouve demann lan: " + err.message);
  } finally {
    busyId = null;
    renderEchanjView();
  }
}

function openRejectModal(id) {
  pendingRejectId = id;
  const modal = document.getElementById("admin-reject-minit-modal");
  const input = document.getElementById("admin-reject-reason-input");
  if (input) input.value = "";
  if (modal) modal.classList.remove("hidden");
}

function closeRejectModal() {
  pendingRejectId = null;
  const modal = document.getElementById("admin-reject-minit-modal");
  if (modal) modal.classList.add("hidden");
}

async function confirmRejectRequest() {
  const id = pendingRejectId;
  if (!id || busyId) return;
  const input = document.getElementById("admin-reject-reason-input");
  const reason = (input?.value || "").trim() || "Rejte pa administratè a";

  closeRejectModal();
  busyId = id;
  renderEchanjView();
  try {
    const now = Date.now();
    const adminUid = auth.currentUser?.uid || "admin";
    const updates = {
      status: "rejected",
      state: "rejected",
      rejectReason: reason,
      rejectedAt: now,
      rejectedBy: adminUid
    };

    const txRef = ref(rtdb, `transactions/${id}`);
    const txSnap = await get(txRef);
    const txData = txSnap.exists() ? txSnap.val() : (allMinuteRequests.find((t) => t.id === id) || {});
    const uid = txData?.uid;

    await update(txRef, updates);

    if (uid) {
      const userTxRef = ref(rtdb, `users/${uid}/transactions/${id}`);
      const userTxSnap = await get(userTxRef);
      if (userTxSnap.exists()) {
        await update(userTxRef, updates);
      }
    }

    await writeExchangeNotification({
      uid,
      id,
      status: "rejected",
      txData,
      reason
    });

    await sendCustomerStatusEmail({
      rtdb,
      source: "transactions",
      tx: { id, ...txData },
      newStatus: "rejected",
      customerName: getUserName(uid, txData.userPhone || txData.phone),
      rejectReason: reason,
      usersMap
    });
  } catch (err) {
    alert("Pa t kapab rejte demann lan: " + err.message);
  } finally {
    busyId = null;
    renderEchanjView();
  }
}

async function deleteRequest(id) {
  if (!confirm(`Èske w vle efase demann ${id} nèt?`)) return;
  busyId = id;
  renderEchanjView();
  try {
    const txRef = ref(rtdb, `transactions/${id}`);
    const txSnap = await get(txRef);
    const uid = txSnap.exists() ? txSnap.val()?.uid : allMinuteRequests.find((t) => t.id === id)?.uid;

    await remove(txRef);

    if (uid) {
      await remove(ref(rtdb, `users/${uid}/transactions/${id}`));
    }
  } catch (err) {
    alert("Pa t kapab efase demann lan: " + err.message);
  } finally {
    busyId = null;
    renderEchanjView();
  }
}

function stopDataListeners() {
  unsubs.forEach((fn) => {
    try { fn(); } catch (_) {}
  });
  unsubs = [];
  isDataListening = false;
}

function listenToData() {
  if (isDataListening) return;
  isDataListening = true;

  unsubs.push(
    onValue(ref(rtdb, ".info/connected"), (snap) => {
      isRtdbConnected = Boolean(snap.val());
      renderConnectionBanner();
    })
  );

  unsubs.push(
    onValue(ref(rtdb, "users"), (snap) => {
      const next = {};
      if (snap.exists()) {
        snap.forEach((child) => {
          next[child.key] = child.val() || {};
        });
      }
      usersMap = next;
      renderEchanjView();
    })
  );

  unsubs.push(
    onValue(ref(rtdb, "settings/systemNumbers"), (snap) => {
      const val = snap.exists() ? (snap.val() || {}) : {};
      systemNumbers = {
        digicel: val.digicel || "",
        natcom: val.natcom || ""
      };
      renderEchanjView();
    })
  );

  unsubs.push(
    onValue(ref(rtdb, "transactions"), (snap) => {
      const prevById = new Map(allMinuteRequests.map((t) => [t.id, t]));
      const list = [];
      const newlyPending = [];

      if (snap.exists()) {
        snap.forEach((child) => {
          const val = child.val() || {};
          const item = { id: child.key, ...val };
          if (isMinuteExchange(item)) {
            list.push(item);
            if (transactionsInitialLoaded && normalizeStatus(item.status) === "pending") {
              const prev = prevById.get(item.id);
              if (!prev || normalizeStatus(prev.status) !== "pending") {
                newlyPending.push(item);
              }
            }
          }
        });
      }

      list.sort((a, b) => {
        const aP = normalizeStatus(a.status) === "pending";
        const bP = normalizeStatus(b.status) === "pending";
        if (aP !== bP) return aP ? -1 : 1;
        return getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt);
      });

      allMinuteRequests = list;
      transactionsInitialLoaded = true;
      renderEchanjView();

      for (const tx of newlyPending) {
        sendAdminPendingAlert({
          rtdb,
          source: "transactions",
          tx,
          customerName: getUserName(tx.uid, tx.userPhone || tx.phone),
          usersMap
        }).catch(() => {});
      }
    })
  );
}

function bindLifecycleEvents() {
  window.addEventListener("online", () => {
    try { goOnline(rtdb); } catch (_) {}
    renderConnectionBanner();
  });

  window.addEventListener("offline", () => {
    isRtdbConnected = false;
    renderConnectionBanner();
  });

  window.addEventListener("pagehide", () => {
    stopDataListeners();
    try { goOffline(rtdb); } catch (_) {}
  });

  window.addEventListener("pageshow", (event) => {
    try { goOnline(rtdb); } catch (_) {}
    if (auth.currentUser && (event.persisted || !isDataListening)) {
      listenToData();
    }
    renderConnectionBanner();
  });
}

function initAdminEchanj() {
  if (isInitialized) return;
  isInitialized = true;

  document.querySelectorAll("[data-minit-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.dataset.minitFilter || "all";
      renderEchanjView();
    });
  });

  const searchInp = document.getElementById("admin-minit-search-input");
  searchInp?.addEventListener("input", (e) => {
    currentSearch = e.target.value || "";
    renderEchanjView();
  });

  document.getElementById("btn-clear-minit-search")?.addEventListener("click", () => {
    if (searchInp) searchInp.value = "";
    currentSearch = "";
    renderEchanjView();
  });

  document.getElementById("admin-minit-users-view")?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-open-minit-user]");
    if (!card) return;
    selectedUserUid = card.dataset.openMinitUser || null;
    currentFilter = "all";
    renderEchanjView();
  });

  document.getElementById("btn-back-to-minit-users")?.addEventListener("click", () => {
    selectedUserUid = null;
    currentFilter = "all";
    renderEchanjView();
  });

  document.getElementById("admin-echanj-minit-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-minit-action][data-id]");
    if (!btn || busyId) return;
    const { minitAction, id } = btn.dataset;
    if (minitAction === "approve") await approveRequest(id);
    if (minitAction === "reject") openRejectModal(id);
    if (minitAction === "delete") await deleteRequest(id);
  });

  document.getElementById("btn-close-reject-minit")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-cancel-reject-minit")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-confirm-reject-minit")?.addEventListener("click", confirmRejectRequest);

  bindLifecycleEvents();
  listenToData();
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    try { goOnline(rtdb); } catch (_) {}
    initAdminEchanj();
    if (!isDataListening) listenToData();
  } else {
    stopDataListeners();
  }
});
