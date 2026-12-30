import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  push,
  onValue,
  update,
  remove,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import {
  resolveRealUserEmail,
  sendAdminPendingAlert,
  sendCustomerStatusEmail
} from "./admin-notify.js";

const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const DEFAULT_PUSH_ENDPOINT = "/.netlify/functions/send-push";

function resolveApp() {
  if (window.__ECHANJ_FIREBASE_APP__) return window.__ECHANJ_FIREBASE_APP__;
  const appInstance = getApps().length
    ? getApp()
    : initializeApp(window.__ECHANJ_FIREBASE_CONFIG__ || {});
  window.__ECHANJ_FIREBASE_APP__ = appInstance;
  return appInstance;
}

function resolveDb(appInstance) {
  if (window.__ECHANJ_RTDB__) return window.__ECHANJ_RTDB__;
  const url = String(
    window.__ECHANJ_RTDB_URL__ || appInstance?.options?.databaseURL || DEFAULT_RTDB_URL
  )
    .trim()
    .replace(/\/+$/, "");
  const dbInstance = /^https?:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(url)
    ? getDatabase(appInstance, url)
    : getDatabase(appInstance);
  window.__ECHANJ_RTDB__ = dbInstance;
  return dbInstance;
}

const app = resolveApp();
const auth = getAuth(app);
const rtdb = resolveDb(app);

let allWithdrawals = [];
let usersProfileMap = {};
let selectedUserUid = null;
let currentFilter = "all"; // "all" | "pending" | "rejected" | "approved"
let currentSearch = "";
let processingDocId = null;
let pendingRejectDocId = null;
let isInitialized = false;
let withdrawalsInitialLoaded = false;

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
  if (typeof ts?.toDate === "function") {
    const dt = ts.toDate();
    return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
  }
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

function getStatusLabel(status) {
  const s = normalizeStatus(status);
  if (s === "approved") return { text: "Apwouve", cls: "status-approved" };
  if (s === "rejected") return { text: "Rejte", cls: "status-rejected" };
  return { text: "An atant", cls: "status-pending" };
}

function getUserDisplayName(uid, fallbackHolder = "", fallbackPhone = "") {
  const u = usersProfileMap[uid] || {};
  return (
    u.fullName ||
    u.fullname ||
    u.name ||
    u.displayName ||
    fallbackHolder ||
    u.phone ||
    fallbackPhone ||
    `Itilizatè (${String(uid || "").slice(0, 8)}...)`
  );
}

function getUserSecondaryInfo(uid) {
  const u = usersProfileMap[uid] || {};
  const parts = [];
  if (u.phone || u.telephone) parts.push(u.phone || u.telephone);
  const realMail = resolveRealUserEmail(uid, {}, usersProfileMap);
  if (realMail) parts.push(realMail);
  if (uid) parts.push(`UID: ${uid}`);
  return parts.join(" • ");
}

function matchesStatusFilter(status, filter) {
  const st = normalizeStatus(status);
  if (filter === "all") return true;
  return st === filter;
}

function buildUsersSummary() {
  const map = new Map();

  for (const item of allWithdrawals) {
    const uid = item.uid || "unknown";
    if (!map.has(uid)) {
      map.set(uid, {
        uid,
        name: getUserDisplayName(uid, item.receiver, item.phone),
        subInfo: getUserSecondaryInfo(uid),
        totalCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        pendingTotalAmount: 0,
        lastCreatedMs: 0,
        items: []
      });
    }

    const entry = map.get(uid);
    const st = normalizeStatus(item.status);
    entry.totalCount += 1;

    if (st === "pending") {
      entry.pendingCount += 1;
      entry.pendingTotalAmount += Number(item.amount) || 0;
    } else if (st === "approved") {
      entry.approvedCount += 1;
    } else if (st === "rejected") {
      entry.rejectedCount += 1;
    }

    const ms = getTimestampMs(item.createdAt);
    if (ms > entry.lastCreatedMs) entry.lastCreatedMs = ms;

    entry.items.push(item);
  }

  const usersList = Array.from(map.values()).filter((u) => {
    if (!currentSearch) return true;
    const hay = [
      u.uid,
      u.name,
      u.subInfo,
      ...u.items.flatMap((t) => [t.id, t.methodKey, t.method, t.phone, t.receiver, t.amount, t.status])
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(currentSearch.toLowerCase());
  });

  usersList.sort((a, b) => {
    if (a.pendingCount > 0 && b.pendingCount === 0) return -1;
    if (b.pendingCount > 0 && a.pendingCount === 0) return 1;
    return b.lastCreatedMs - a.lastCreatedMs;
  });

  return usersList;
}

function updateStatsUI(totalUsersCount) {
  const pendingItems = allWithdrawals.filter((t) => normalizeStatus(t.status) === "pending");
  const pendingCount = pendingItems.length;
  const pendingVolume = pendingItems.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const elUsers = document.getElementById("admin-retre-count-users");
  const elPending = document.getElementById("admin-retre-count-pending");
  const elVolume = document.getElementById("admin-retre-pending-total");

  if (elUsers) elUsers.textContent = String(totalUsersCount);
  if (elPending) elPending.textContent = String(pendingCount);
  if (elVolume) elVolume.textContent = formatHtg(pendingVolume);
}

function renderUsersListView(usersList) {
  const usersViewEl = document.getElementById("admin-retre-users-view");
  const detailViewEl = document.getElementById("admin-retre-user-detail-view");
  if (!usersViewEl || !detailViewEl) return;

  usersViewEl.classList.remove("hidden");
  detailViewEl.classList.add("hidden");

  if (usersList.length === 0) {
    usersViewEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn itilizatè ki gen demann retrè pou kounye a.</div>`;
    return;
  }

  usersViewEl.innerHTML = usersList
    .map((u) => {
      const hasPending = u.pendingCount > 0;
      return `
        <button type="button" class="admin-user-row-card ${hasPending ? "has-pending" : ""}" data-open-retre-user="${u.uid}">
          <div class="admin-user-row-main">
            <div class="admin-user-name">
              <i class="fas fa-user-circle"></i>
              <span>${u.name}</span>
            </div>
            <div class="admin-user-sub">${u.subInfo || u.uid}</div>
            <div class="admin-user-meta-chips">
              <span class="chip-total">Total: ${u.totalCount}</span>
              <span class="chip-pending">An atant: ${u.pendingCount}</span>
              <span class="chip-approved">Apwouve: ${u.approvedCount}</span>
              <span class="chip-rejected">Rejte: ${u.rejectedCount}</span>
            </div>
          </div>

          <div class="admin-user-row-right">
            ${u.pendingTotalAmount > 0 ? `<div class="admin-user-pending-amt">${formatHtg(u.pendingTotalAmount)}</div>` : ""}
            <span class="admin-open-user-link">
              Ouvri paj retrè <i class="fas fa-chevron-right"></i>
            </span>
          </div>
        </button>
      `;
    })
    .join("");
}

function renderSelectedUserDetailView() {
  const usersViewEl = document.getElementById("admin-retre-users-view");
  const detailViewEl = document.getElementById("admin-retre-user-detail-view");
  const bannerEl = document.getElementById("admin-retre-selected-user-banner");
  const listEl = document.getElementById("admin-retre-list");
  if (!usersViewEl || !detailViewEl || !listEl) return;

  usersViewEl.classList.add("hidden");
  detailViewEl.classList.remove("hidden");

  const allUserItems = allWithdrawals.filter((tx) => (tx.uid || "unknown") === selectedUserUid);

  const userItems = allUserItems.filter((tx) => {
    if (!matchesStatusFilter(tx.status, currentFilter)) return false;
    if (!currentSearch) return true;
    const hay = [tx.id, tx.methodKey, tx.method, tx.phone, tx.receiver, tx.amount, tx.status, tx.rejectReason]
      .join(" ")
      .toLowerCase();
    return hay.includes(currentSearch.toLowerCase());
  });

  if (bannerEl) {
    const uName = getUserDisplayName(selectedUserUid);
    const uSub = getUserSecondaryInfo(selectedUserUid);
    bannerEl.innerHTML = `
      <div>
        <strong>${uName}</strong>
        <div class="admin-user-sub">${uSub}</div>
      </div>
      <span class="admin-user-tx-badge">${userItems.length} / ${allUserItems.length} demann</span>
    `;
  }

  if (userItems.length === 0) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn demann retrè pou klas sa a pou itilizatè sa a.</div>`;
    return;
  }

  listEl.innerHTML = userItems
    .map((tx) => {
      const stInfo = getStatusLabel(tx.status);
      const isPending = stInfo.cls === "status-pending";
      const busy = processingDocId === tx.id;
      const methodTitle = tx.method || String(tx.methodKey || "").toUpperCase() || "--";

      return `
        <div class="admin-tx-card ${stInfo.cls}" data-doc-id="${tx.id}">
          <div class="admin-tx-top">
            <div>
              <strong>${methodTitle}</strong> • <span>${formatDate(tx.createdAt)}</span>
              <div class="admin-tx-id">ID: ${tx.id}</div>
            </div>
            <span class="admin-tx-badge ${stInfo.cls}">${stInfo.text}</span>
          </div>

          <div class="admin-tx-body">
            <div><span>Montan retrè:</span> <strong class="highlight-green">${formatHtg(tx.amount)}</strong></div>
            <div><span>Nimewo kont:</span> <strong>${tx.phone ? `+509 ${tx.phone}` : "--"}</strong></div>
            <div><span>Titulè kont:</span> <strong>${tx.receiver || "--"}</strong></div>
            <div><span>Itilizatè UID:</span> <code>${tx.uid || "--"}</code></div>
            ${tx.rejectReason ? `<div class="reject-note"><span>Rezon rejè:</span> <strong>${tx.rejectReason}</strong></div>` : ""}
          </div>

          <div class="admin-tx-actions">
            ${
              isPending
                ? `
                  <button type="button" class="btn-approve-minit" data-retre-action="approve" data-id="${tx.id}" ${busy ? "disabled" : ""}>
                    ${busy ? "N ap trete..." : "Apwouve Retrè"}
                  </button>
                  <button type="button" class="btn-reject-minit" data-retre-action="reject" data-id="${tx.id}" ${busy ? "disabled" : ""}>
                    Rejte
                  </button>
                `
                : ""
            }
            <button type="button" class="btn-delete-minit" data-retre-action="delete" data-id="${tx.id}" ${busy ? "disabled" : ""}>
              Efase
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function syncFilterButtonsUI() {
  document.querySelectorAll("[data-retre-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.retreFilter === currentFilter);
  });
}

function renderRetreView() {
  const usersList = buildUsersSummary();
  updateStatsUI(usersList.length);

  if (selectedUserUid) {
    const stillExists = allWithdrawals.some((t) => (t.uid || "unknown") === selectedUserUid);
    if (!stillExists) {
      selectedUserUid = null;
      currentFilter = "all";
    }
  }

  syncFilterButtonsUI();

  if (selectedUserUid) {
    renderSelectedUserDetailView();
  } else {
    renderUsersListView(usersList);
  }
}

async function sendApprovalPushNotification({ uid, title, message, txId, category = "retre" }) {
  if (!uid) return;
  const endpoint = String(
    window.__ECHANJ_PUSH_ENDPOINT__ ||
    window.EP_PUSH_ENDPOINT ||
    DEFAULT_PUSH_ENDPOINT
  ).trim();
  const headers = { "Content-Type": "application/json" };
  if (window.__ECHANJ_PUSH_WEBHOOK_SECRET__) {
    headers["x-webhook-secret"] = String(window.__ECHANJ_PUSH_WEBHOOK_SECRET__);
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
      console.warn("[retre] Repons push OneSignal:", res.status, errText);
    }
  } catch (err) {
    console.warn("[retre] Pa t ka voye push OneSignal:", err);
  }
}

async function writeWithdrawalNotification({ uid, docId, status, amount, reason = "" }) {
  if (!uid) return;
  const amtText = formatHtg(amount);
  const isApproved = status === "approved";
  const title = isApproved ? "Retrè Apwouve" : "Retrè Rejte";
  const message = isApproved
    ? `Demann retrè ${amtText} (#${docId}) apwouve.`
    : `Demann retrè ${amtText} (#${docId}) rejte${reason ? `: ${reason}` : "."}`;

  try {
    await push(ref(rtdb, "notifications"), {
      userId: String(uid),
      txId: String(docId || ""),
      type: "withdrawal",
      tabCategory: "retre",
      status,
      title,
      message,
      read: false,
      targetSection: "paj-istorik",
      createdAt: Date.now()
    });
  } catch (err) {
    console.warn("[retre] Pa t ka ekri notifikasyon RTDB:", err);
  }

  await sendApprovalPushNotification({
    uid,
    title,
    message,
    txId: docId,
    category: "retre"
  });
}

async function syncUserWithdrawalHistory(uid, docId, patch) {
  if (!uid || !docId) return;
  try {
    const userTxRef = ref(rtdb, `users/${uid}/user_transactions/${docId}`);
    const snap = await get(userTxRef);
    if (snap.exists()) {
      await update(userTxRef, patch);
    }
  } catch (err) {
    console.warn("[retre] Pa t ka senkronize user_transactions:", err);
  }
}

async function approveRetreRequest(docId) {
  const item = allWithdrawals.find((t) => t.id === docId);
  if (!item) return;

  processingDocId = docId;
  renderRetreView();

  try {
    const txRef = ref(rtdb, `withdrawals/${docId}`);
    const txSnap = await get(txRef);
    const txData = txSnap.exists() ? txSnap.val() : item;
    const uid = txData?.uid || item.uid;
    const refundAmt = Number(txData?.amount ?? item.amount) || 0;
    const now = Date.now();
    const adminUid = auth.currentUser?.uid || "admin";

    const approvedPatch = {
      status: "approved",
      statusLabel: "Approuvé",
      approvedAt: now,
      approvedBy: adminUid
    };

    await update(txRef, approvedPatch);

    if (uid && !txData?.balanceRefunded && refundAmt < 0) {
      await runTransaction(ref(rtdb, `users/${uid}/balance`), (curr) => (Number(curr) || 0) + Math.abs(refundAmt));
    }

    await syncUserWithdrawalHistory(uid, docId, approvedPatch);

    await writeWithdrawalNotification({
      uid,
      docId,
      status: "approved",
      amount: refundAmt
    });

    await sendCustomerStatusEmail({
      rtdb,
      source: "withdrawals",
      tx: { id: docId, ...txData },
      newStatus: "approved",
      customerName: getUserDisplayName(uid, txData?.receiver || item.receiver, txData?.phone || item.phone),
      usersMap: usersProfileMap
    });
    alert(`Demann retrè ${docId} (${formatHtg(item.amount)}) apwouve.`);
  } catch (err) {
    console.error("Erè apwobasyon retrè RTDB:", err);
    alert("Erè pandan apwobasyon retrè a: " + err.message);
  } finally {
    processingDocId = null;
    renderRetreView();
  }
}

function openRejectRetreModal(docId) {
  pendingRejectDocId = docId;
  const modal = document.getElementById("admin-reject-retre-modal");
  const input = document.getElementById("admin-reject-retre-reason-input");
  if (input) {
    input.value = "";
    setTimeout(() => input.focus(), 40);
  }
  if (modal) modal.classList.remove("hidden");
}

function closeRejectRetreModal() {
  pendingRejectDocId = null;
  const modal = document.getElementById("admin-reject-retre-modal");
  if (modal) modal.classList.add("hidden");
}

async function confirmRejectRetreRequest() {
  const docId = pendingRejectDocId;
  if (!docId || processingDocId) return;

  const item = allWithdrawals.find((t) => t.id === docId) || { id: docId };
  const input = document.getElementById("admin-reject-retre-reason-input");
  const reasonText = (input ? input.value : "").trim() || "Rejte pa administratè a";

  closeRejectRetreModal();
  processingDocId = docId;
  renderRetreView();

  try {
    const txRef = ref(rtdb, `withdrawals/${docId}`);
    const txSnap = await get(txRef);
    const txData = txSnap.exists() ? txSnap.val() : item;
    const uid = txData?.uid || item.uid;
    const now = Date.now();

    const rejectedPatch = {
      status: "rejected",
      statusLabel: "Rejeté",
      rejectReason: reasonText,
      rejectedAt: now,
      rejectedBy: auth.currentUser?.uid || "admin"
    };

    await update(txRef, rejectedPatch);
    await syncUserWithdrawalHistory(uid, docId, rejectedPatch);

    await writeWithdrawalNotification({
      uid,
      docId,
      status: "rejected",
      amount: txData?.amount ?? item.amount,
      reason: reasonText
    });

    await sendCustomerStatusEmail({
      rtdb,
      source: "withdrawals",
      tx: { id: docId, ...txData },
      newStatus: "rejected",
      rejectReason: reasonText,
      customerName: getUserDisplayName(uid, txData?.receiver || item.receiver, txData?.phone || item.phone),
      usersMap: usersProfileMap
    });
  } catch (err) {
    console.error("Erè rejè retrè RTDB:", err);
    alert("Pa t kapab rejte demann retrè a: " + err.message);
  } finally {
    processingDocId = null;
    renderRetreView();
  }
}

async function deleteRetreRequest(docId) {
  if (!confirm(`Èske w sèten ou vle efase demann retrè ${docId} nèt?`)) return;

  processingDocId = docId;
  renderRetreView();

  try {
    await remove(ref(rtdb, `withdrawals/${docId}`));
  } catch (err) {
    console.error("Erè sipresyon retrè RTDB:", err);
    alert("Pa t kapab efase demann lan: " + err.message);
  } finally {
    processingDocId = null;
    renderRetreView();
  }
}

function listenToUsersProfiles() {
  onValue(
    ref(rtdb, "users"),
    (snapshot) => {
      const nextMap = {};
      if (snapshot.exists()) {
        snapshot.forEach((child) => {
          nextMap[child.key] = child.val() || {};
        });
      }
      usersProfileMap = nextMap;
      renderRetreView();
    },
    (err) => {
      console.warn("Lekti profil users RTDB:", err);
    }
  );
}

function listenToWithdrawalsRtdb() {
  onValue(
    ref(rtdb, "withdrawals"),
    (snapshot) => {
      const prevById = new Map(allWithdrawals.map((t) => [t.id, t]));
      const list = [];
      const newlyPending = [];

      if (snapshot.exists()) {
        snapshot.forEach((child) => {
          const val = child.val() || {};
          const item = { id: child.key, ...val };
          list.push(item);

          if (withdrawalsInitialLoaded && normalizeStatus(item.status) === "pending") {
            const prev = prevById.get(item.id);
            if (!prev || normalizeStatus(prev.status) !== "pending") {
              newlyPending.push(item);
            }
          }
        });
      }

      list.sort((a, b) => {
        const aPend = normalizeStatus(a.status) === "pending";
        const bPend = normalizeStatus(b.status) === "pending";
        if (aPend !== bPend) return aPend ? -1 : 1;
        return getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt);
      });

      allWithdrawals = list;
      withdrawalsInitialLoaded = true;
      renderRetreView();

      for (const tx of newlyPending) {
        sendAdminPendingAlert({
          rtdb,
          source: "withdrawals",
          tx,
          customerName: getUserDisplayName(tx.uid, tx.receiver, tx.phone),
          usersMap: usersProfileMap
        }).catch(() => {});
      }
    },
    (err) => {
      console.warn("Lekti withdrawals RTDB:", err);
      allWithdrawals = [];
      renderRetreView();
    }
  );
}

function initAdminRetre() {
  if (isInitialized) return;
  isInitialized = true;

  document.querySelectorAll("[data-retre-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.dataset.retreFilter || "all";
      renderRetreView();
    });
  });

  const searchInput = document.getElementById("admin-retre-search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      currentSearch = e.target.value.trim();
      renderRetreView();
    });
  }

  const usersViewEl = document.getElementById("admin-retre-users-view");
  if (usersViewEl) {
    usersViewEl.addEventListener("click", (e) => {
      const card = e.target.closest("[data-open-retre-user]");
      if (!card) return;
      selectedUserUid = card.dataset.openRetreUser || null;
      currentFilter = "all";
      renderRetreView();
    });
  }

  const backBtn = document.getElementById("btn-back-to-retre-users");
  if (backBtn) {
    backBtn.addEventListener("click", () => {
      selectedUserUid = null;
      currentFilter = "all";
      renderRetreView();
    });
  }

  const listEl = document.getElementById("admin-retre-list");
  if (listEl) {
    listEl.addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-retre-action][data-id]");
      if (!btn) return;
      const action = btn.dataset.retreAction;
      const docId = btn.dataset.id;
      if (!docId || processingDocId) return;

      if (action === "approve") await approveRetreRequest(docId);
      if (action === "reject") openRejectRetreModal(docId);
      if (action === "delete") await deleteRetreRequest(docId);
    });
  }

  document.getElementById("btn-close-reject-retre")?.addEventListener("click", closeRejectRetreModal);
  document.getElementById("btn-cancel-reject-retre")?.addEventListener("click", closeRejectRetreModal);
  document.getElementById("btn-confirm-reject-retre")?.addEventListener("click", confirmRejectRetreRequest);

  listenToUsersProfiles();
  listenToWithdrawalsRtdb();
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    initAdminRetre();
  }
});
