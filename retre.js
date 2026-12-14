import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  update,
  remove
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

function resolveApp() {
  if (window.__ECHANJ_FIREBASE_APP__) return window.__ECHANJ_FIREBASE_APP__;
  if (getApps().length) return getApp();
  return initializeApp(window.__ECHANJ_FIREBASE_CONFIG__ || {});
}

const app = resolveApp();
const auth = getAuth(app);
const rtdb = getDatabase(app);

let allWithdrawals = [];
let usersProfileMap = {};
let selectedUserUid = null;
let currentFilter = "all"; // "all" | "pending" | "rejected" | "approved"
let currentSearch = "";
let processingDocId = null;
let updatingBalanceUid = null;
let pendingRejectDocId = null;
let isInitialized = false;

function formatHtg(val) {
  const num = Number(val) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} HTG`;
}

function getUserBalance(uid) {
  const u = usersProfileMap[uid] || {};
  const raw = u.balance ?? u.solde ?? u.walletBalance ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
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
  if (u.email) parts.push(u.email);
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
    const balance = getUserBalance(uid);
    if (!map.has(uid)) {
      map.set(uid, {
        uid,
        name: getUserDisplayName(uid, item.receiver, item.phone),
        subInfo: getUserSecondaryInfo(uid),
        balance,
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
    entry.balance = balance;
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
      u.balance,
      formatHtg(u.balance),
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

async function editClientBalance(uid) {
  if (!uid || uid === "unknown" || updatingBalanceUid) return;

  const currentBal = getUserBalance(uid);
  const clientName = getUserDisplayName(uid);
  const inputStr = prompt(
    `Balans aktyèl ${clientName} : ${formatHtg(currentBal)}\nAntre nouvo balans lan (an HTG) :`,
    currentBal.toFixed(2)
  );

  if (inputStr === null) return;

  const cleaned = String(inputStr).replace(/,/g, ".").replace(/htg/gi, "").trim();
  const nextBalance = Number(cleaned);

  if (!cleaned || !Number.isFinite(nextBalance) || nextBalance < 0) {
    alert("Tanpri antre yon montan balans ki valab (0 oswa plis).");
    return;
  }

  const roundedBalance = Number(nextBalance.toFixed(2));
  updatingBalanceUid = uid;
  renderRetreView();

  try {
    await update(ref(rtdb, `users/${uid}`), {
      balance: roundedBalance,
      balanceUpdatedAt: Date.now(),
      balanceUpdatedBy: auth.currentUser?.uid || "admin"
    });
    alert(`Balans ${clientName} mete sou ${formatHtg(roundedBalance)}.`);
  } catch (err) {
    console.error("Erè mizajou balans kliyan:", err);
    alert("Pa t kapab modifye balans lan: " + err.message);
  } finally {
    updatingBalanceUid = null;
    renderRetreView();
  }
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
      const busyBal = updatingBalanceUid === u.uid;
      return `
        <div class="admin-user-row-card ${hasPending ? "has-pending" : ""}" data-open-retre-user="${u.uid}">
          <div class="admin-user-row-main">
            <div class="admin-user-name">
              <i class="fas fa-user-circle"></i>
              <span>${u.name}</span>
            </div>
            <div class="admin-user-sub">${u.subInfo || u.uid}</div>
            <div class="admin-user-balance-line">
              <span>Solde kont:</span>
              <strong class="highlight-green">${formatHtg(u.balance)}</strong>
              <button type="button" class="btn-edit-balance-minit" data-edit-balance-uid="${u.uid}" ${busyBal ? "disabled" : ""}>
                ${busyBal ? "N ap sove..." : "Modifye Balans"}
              </button>
            </div>
            <div class="admin-user-meta-chips">
              <span class="chip-total">Total: ${u.totalCount}</span>
              <span class="chip-pending">An atant: ${u.pendingCount}</span>
              <span class="chip-approved">Apwouve: ${u.approvedCount}</span>
              <span class="chip-rejected">Rejte: ${u.rejectedCount}</span>
            </div>
          </div>

          <div class="admin-user-row-right">
            <div class="admin-user-balance-badge">Solde: <strong>${formatHtg(u.balance)}</strong></div>
            ${u.pendingTotalAmount > 0 ? `<div class="admin-user-pending-amt">${formatHtg(u.pendingTotalAmount)}</div>` : ""}
            <span class="admin-open-user-link">
              Ouvri paj retrè <i class="fas fa-chevron-right"></i>
            </span>
          </div>
        </div>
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
    const uBalance = getUserBalance(selectedUserUid);
    const busyBal = updatingBalanceUid === selectedUserUid;
    bannerEl.innerHTML = `
      <div>
        <strong>${uName}</strong>
        <div class="admin-user-sub">${uSub}</div>
        <div class="admin-user-balance-line">
          <span>Solde disponib:</span>
          <strong class="highlight-green">${formatHtg(uBalance)}</strong>
          <button type="button" class="btn-edit-balance-minit" data-edit-balance-uid="${selectedUserUid}" ${busyBal ? "disabled" : ""}>
            ${busyBal ? "N ap sove..." : "Modifye Balans"}
          </button>
        </div>
      </div>
      <div class="admin-user-banner-right">
        <span class="admin-user-balance-badge">Solde: <strong>${formatHtg(uBalance)}</strong></span>
        <span class="admin-user-tx-badge">${userItems.length} / ${allUserItems.length} demann</span>
      </div>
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
      const clientUid = tx.uid || "unknown";
      const busyBal = updatingBalanceUid === clientUid;
      const methodTitle = tx.method || String(tx.methodKey || "").toUpperCase() || "--";
      const clientBalance = getUserBalance(clientUid);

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
            <div>
              <span>Solde aktyèl kliyan:</span>
              <strong class="highlight-green">${formatHtg(clientBalance)}</strong>
              <button type="button" class="btn-edit-balance-minit" data-edit-balance-uid="${clientUid}" ${busyBal ? "disabled" : ""}>
                ${busyBal ? "N ap sove..." : "Modifye Balans"}
              </button>
            </div>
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

async function approveRetreRequest(docId) {
  const item = allWithdrawals.find((t) => t.id === docId);
  if (!item) return;

  processingDocId = docId;
  renderRetreView();

  try {
    await update(ref(rtdb, `withdrawals/${docId}`), {
      status: "approved",
      statusLabel: "Approuvé",
      approvedAt: Date.now(),
      approvedBy: auth.currentUser?.uid || "admin"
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

  const input = document.getElementById("admin-reject-retre-reason-input");
  const reasonText = (input ? input.value : "").trim() || "Rejte pa administratè a";

  closeRejectRetreModal();
  processingDocId = docId;
  renderRetreView();

  try {
    await update(ref(rtdb, `withdrawals/${docId}`), {
      status: "rejected",
      statusLabel: "Rejeté",
      rejectReason: reasonText,
      rejectedAt: Date.now(),
      rejectedBy: auth.currentUser?.uid || "admin"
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
      const list = [];
      if (snapshot.exists()) {
        snapshot.forEach((child) => {
          const val = child.val() || {};
          list.push({
            id: child.key,
            ...val
          });
        });
      }

      list.sort((a, b) => {
        const aPend = normalizeStatus(a.status) === "pending";
        const bPend = normalizeStatus(b.status) === "pending";
        if (aPend !== bPend) return aPend ? -1 : 1;
        return getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt);
      });

      allWithdrawals = list;
      renderRetreView();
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
    usersViewEl.addEventListener("click", async (e) => {
      const editBalBtn = e.target.closest("[data-edit-balance-uid]");
      if (editBalBtn) {
        e.preventDefault();
        e.stopPropagation();
        await editClientBalance(editBalBtn.dataset.editBalanceUid);
        return;
      }

      const card = e.target.closest("[data-open-retre-user]");
      if (!card) return;
      selectedUserUid = card.dataset.openRetreUser || null;
      currentFilter = "all";
      renderRetreView();
    });
  }

  const bannerEl = document.getElementById("admin-retre-selected-user-banner");
  if (bannerEl) {
    bannerEl.addEventListener("click", async (e) => {
      const editBalBtn = e.target.closest("[data-edit-balance-uid]");
      if (!editBalBtn) return;
      e.preventDefault();
      e.stopPropagation();
      await editClientBalance(editBalBtn.dataset.editBalanceUid);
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
      const editBalBtn = e.target.closest("[data-edit-balance-uid]");
      if (editBalBtn) {
        e.preventDefault();
        e.stopPropagation();
        await editClientBalance(editBalBtn.dataset.editBalanceUid);
        return;
      }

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
```[cite: 9]
