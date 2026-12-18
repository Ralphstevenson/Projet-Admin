import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  update,
  remove,
  runTransaction,
  get
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const app = getApp();
const auth = getAuth(app);
const rtdb =
  (typeof window !== "undefined" && window.__ECHANJ_RTDB__) ||
  getDatabase(app, RTDB_URL);

if (typeof window !== "undefined" && !window.__ECHANJ_RTDB__) {
  window.__ECHANJ_RTDB__ = rtdb;
}

const FALLBACK_SYS_NUMS = {
  digicel: "34132015",
  natcom: "32160708"
};

let allMinuteTransactions = [];
let usersProfileMap = {};
let selectedUserUid = null; // null = lis itilizatè yo; uid = paj demann moun lan nèt
let currentFilter = "all"; // "all" | "pending" | "rejected" | "approved"
let currentSearch = "";
let processingTxId = null;
let pendingRejectTxId = null;
let isInitialized = false;
let activeListenersUid = null;
let unsubUsers = null;
let unsubTx = null;

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function notifyAdmin(message, type = "info") {
  if (typeof window.showAlert === "function") {
    window.showAlert(message, type === "error" ? "danger" : type);
    return;
  }
  console.log(`[Échanj Plus Admin ${type}]`, message);
}

function formatHtg(val) {
  const num = Number(val) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} HTG`;
}

function formatDate(isoOrTs) {
  if (!isoOrTs) return "--";
  const d = new Date(isoOrTs);
  if (Number.isNaN(d.getTime())) return String(isoOrTs);
  return `${d.toLocaleDateString("fr-FR")} ${d.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

function formatPhone509(raw) {
  const digits = String(raw ?? "").replace(/\D+/g, "").trim();
  if (!digits) return "--";
  const last8 = digits.length >= 8 ? digits.slice(-8) : digits;
  return `+509 ${last8}`;
}

function extractSystemPhoneFromTx(tx) {
  if (tx?.systemPhone) return String(tx.systemPhone);

  const ussd = String(tx?.ussdSent || "");
  const match509 = ussd.match(/509(\d{8})/);
  if (match509) return match509[1];

  const rezo = String(tx?.rezo || "").toLowerCase().trim();
  if (rezo === "natcom") return FALLBACK_SYS_NUMS.natcom;
  return FALLBACK_SYS_NUMS.digicel;
}

function getSenderPhoneRaw(tx) {
  const u = usersProfileMap[tx?.uid] || {};
  return (
    tx?.senderPhone ||
    tx?.userPhone ||
    tx?.clientPhone ||
    u.phone ||
    u.telephone ||
    ""
  );
}

function getSenderPhoneDisplay(tx) {
  const raw = getSenderPhoneRaw(tx);
  return raw ? formatPhone509(raw) : "--";
}

function getSystemPhoneDisplay(tx) {
  return formatPhone509(extractSystemPhoneFromTx(tx));
}

function normalizeStatus(status) {
  const s = String(status || "pending").toLowerCase();
  if (s === "approved" || s === "valide") return "approved";
  if (s === "rejected" || s === "rejete") return "rejected";
  return "pending";
}

function getStatusLabel(status) {
  const s = normalizeStatus(status);
  if (s === "approved") return { text: "Apwouve", cls: "status-approved" };
  if (s === "rejected") return { text: "Rejte", cls: "status-rejected" };
  return { text: "An atant", cls: "status-pending" };
}

function getUserDisplayName(uid, fallbackPhone = "") {
  const u = usersProfileMap[uid] || {};
  return (
    u.fullName ||
    u.name ||
    u.displayName ||
    u.username ||
    u.phone ||
    u.telephone ||
    fallbackPhone ||
    `Itilizatè (${String(uid || "").slice(0, 8)}...)`
  );
}

function getUserSecondaryInfo(uid) {
  const u = usersProfileMap[uid] || {};
  const parts = [];
  if (u.phone || u.telephone) parts.push(formatPhone509(u.phone || u.telephone));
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

  for (const tx of allMinuteTransactions) {
    const uid = tx.uid || "unknown";
    const senderRaw = getSenderPhoneRaw(tx);
    const sysRaw = extractSystemPhoneFromTx(tx);

    if (!map.has(uid)) {
      map.set(uid, {
        uid,
        name: getUserDisplayName(uid, senderRaw),
        subInfo: getUserSecondaryInfo(uid),
        totalCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        pendingNetTotal: 0,
        lastCreatedAt: tx.createdAt || "",
        phonesUsed: new Set(),
        systemPhonesUsed: new Set(),
        txs: []
      });
    }

    const entry = map.get(uid);
    if (senderRaw) entry.phonesUsed.add(formatPhone509(senderRaw));
    if (sysRaw) entry.systemPhonesUsed.add(formatPhone509(sysRaw));

    const st = normalizeStatus(tx.status);
    entry.totalCount += 1;

    if (st === "pending") {
      entry.pendingCount += 1;
      entry.pendingNetTotal += Number(tx.netAmount) || 0;
    } else if (st === "approved") {
      entry.approvedCount += 1;
    } else if (st === "rejected") {
      entry.rejectedCount += 1;
    }

    if (String(tx.createdAt || "") > String(entry.lastCreatedAt || "")) {
      entry.lastCreatedAt = tx.createdAt || "";
    }

    entry.txs.push(tx);
  }

  const usersList = Array.from(map.values())
    .map((entry) => ({
      ...entry,
      phonesList: Array.from(entry.phonesUsed),
      systemPhonesList: Array.from(entry.systemPhonesUsed)
    }))
    .filter((u) => {
      if (!currentSearch) return true;
      const hay = [
        u.uid,
        u.name,
        u.subInfo,
        ...u.phonesList,
        ...u.systemPhonesList,
        ...u.txs.flatMap((t) => [
          t.id,
          t.rezo,
          t.amount,
          t.senderPhone,
          t.userPhone,
          t.systemPhone,
          t.ussdSent,
          t.status
        ])
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(currentSearch.toLowerCase());
    });

  usersList.sort((a, b) => {
    if (a.pendingCount > 0 && b.pendingCount === 0) return -1;
    if (b.pendingCount > 0 && a.pendingCount === 0) return 1;
    return String(b.lastCreatedAt || "").localeCompare(String(a.lastCreatedAt || ""));
  });

  return usersList;
}

function updateStatsUI(totalUsersCount) {
  const pendingCount = allMinuteTransactions.filter((t) => normalizeStatus(t.status) === "pending").length;
  const approvedCount = allMinuteTransactions.filter((t) => normalizeStatus(t.status) === "approved").length;
  const pendingVolume = allMinuteTransactions
    .filter((t) => normalizeStatus(t.status) === "pending")
    .reduce((sum, t) => sum + (Number(t.netAmount) || 0), 0);

  const elUsers = document.getElementById("admin-minit-count-users");
  const elPending = document.getElementById("admin-minit-count-pending");
  const elApproved = document.getElementById("admin-minit-count-approved");
  const elVolume = document.getElementById("admin-minit-pending-net");

  if (elUsers) elUsers.textContent = String(totalUsersCount);
  if (elPending) elPending.textContent = String(pendingCount);
  if (elApproved) elApproved.textContent = String(approvedCount);
  if (elVolume) elVolume.textContent = formatHtg(pendingVolume);
}

function renderUsersListView(usersList) {
  const usersViewEl = document.getElementById("admin-minit-users-view");
  const detailViewEl = document.getElementById("admin-minit-user-detail-view");
  if (!usersViewEl || !detailViewEl) return;

  usersViewEl.classList.remove("hidden");
  detailViewEl.classList.add("hidden");

  if (usersList.length === 0) {
    usersViewEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn itilizatè ki gen demann echanj minit pou kritè sa yo.</div>`;
    return;
  }

  usersViewEl.innerHTML = usersList
    .map((u) => {
      const hasPending = u.pendingCount > 0;
      const senderSummary = u.phonesList.length ? u.phonesList.join(", ") : "--";
      const sysSummary = u.systemPhonesList.length ? u.systemPhonesList.join(", ") : "--";

      return `
        <button type="button" class="admin-user-row-card ${hasPending ? "has-pending" : ""}" data-open-user="${escapeHtml(u.uid)}">
          <div class="admin-user-row-main">
            <div class="admin-user-name">
              <i class="fas fa-user-circle"></i>
              <span>${escapeHtml(u.name)}</span>
            </div>
            <div class="admin-user-sub">${escapeHtml(u.subInfo || u.uid)}</div>
            <div class="admin-user-phones-line">
              <span>Voye minit: <strong>${escapeHtml(senderSummary)}</strong></span> •
              <span>Sistèm: <strong>${escapeHtml(sysSummary)}</strong></span>
            </div>
            <div class="admin-user-meta-chips">
              <span class="chip-total">Total: ${u.totalCount}</span>
              <span class="chip-pending">An atant: ${u.pendingCount}</span>
              <span class="chip-approved">Apwouve: ${u.approvedCount}</span>
              <span class="chip-rejected">Rejte: ${u.rejectedCount}</span>
            </div>
          </div>

          <div class="admin-user-row-right">
            ${u.pendingNetTotal > 0 ? `<div class="admin-user-pending-amt">${formatHtg(u.pendingNetTotal)}</div>` : ""}
            <span class="admin-open-user-link">
              Ouvri paj demann lan <i class="fas fa-chevron-right"></i>
            </span>
          </div>
        </button>
      `;
    })
    .join("");
}

function renderSelectedUserDetailView() {
  const usersViewEl = document.getElementById("admin-minit-users-view");
  const detailViewEl = document.getElementById("admin-minit-user-detail-view");
  const bannerEl = document.getElementById("admin-selected-user-banner");
  const listEl = document.getElementById("admin-echanj-minit-list");
  if (!usersViewEl || !detailViewEl || !listEl) return;

  usersViewEl.classList.add("hidden");
  detailViewEl.classList.remove("hidden");

  const allUserTxs = allMinuteTransactions.filter((tx) => (tx.uid || "unknown") === selectedUserUid);

  const userTxs = allUserTxs.filter((tx) => {
    if (!matchesStatusFilter(tx.status, currentFilter)) return false;

    if (!currentSearch) return true;
    const hay = [
      tx.id,
      tx.rezo,
      tx.senderPhone,
      tx.userPhone,
      tx.systemPhone,
      tx.ussdSent,
      tx.amount,
      tx.status,
      tx.rejectReason
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(currentSearch.toLowerCase());
  });

  if (bannerEl) {
    const uName = getUserDisplayName(selectedUserUid);
    const uSub = getUserSecondaryInfo(selectedUserUid);
    bannerEl.innerHTML = `
      <div>
        <strong>${escapeHtml(uName)}</strong>
        <div class="admin-user-sub">${escapeHtml(uSub)}</div>
      </div>
      <span class="admin-user-tx-badge">${userTxs.length} / ${allUserTxs.length} demann</span>
    `;
  }

  if (userTxs.length === 0) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn demann echanj minit pou klas sa a pou itilizatè sa a.</div>`;
    return;
  }

  listEl.innerHTML = userTxs
    .map((tx) => {
      const stInfo = getStatusLabel(tx.status);
      const isPending = stInfo.cls === "status-pending";
      const busy = processingTxId === tx.id;
      const rezoLabel = String(tx.rezo || "").toUpperCase() || "--";
      const senderPhoneDisp = getSenderPhoneDisplay(tx);
      const systemPhoneDisp = getSystemPhoneDisplay(tx);

      return `
        <div class="admin-tx-card ${stInfo.cls}" data-tx-id="${escapeHtml(tx.id)}">
          <div class="admin-tx-top">
            <div>
              <strong>${escapeHtml(rezoLabel)}</strong> • <span>${escapeHtml(formatDate(tx.createdAt))}</span>
              <div class="admin-tx-id">ID: ${escapeHtml(tx.id)}</div>
            </div>
            <span class="admin-tx-badge ${stInfo.cls}">${escapeHtml(stInfo.text)}</span>
          </div>

          <div class="admin-tx-body">
            <div><span>Minit voye:</span> <strong>${formatHtg(tx.amount)}</strong></div>
            <div><span>Frè (${Number(tx.feePercent) || 0}%):</span> <strong>-${formatHtg(tx.feeAmount)}</strong></div>
            <div><span>Nèt pou resevwa:</span> <strong class="highlight-green">${formatHtg(tx.netAmount)}</strong></div>
            <div><span>Nimewo ki voye minit:</span> <strong class="highlight-yellow">${escapeHtml(senderPhoneDisp)}</strong></div>
            <div><span>Nimewo sistèm:</span> <strong class="highlight-blue">${escapeHtml(systemPhoneDisp)}</strong></div>
            <div><span>Kòd USSD:</span> <code>${escapeHtml(tx.ussdSent || "--")}</code></div>
            <div><span>Itilizatè UID:</span> <code>${escapeHtml(tx.uid || "--")}</code></div>
            ${tx.rejectReason ? `<div class="reject-note"><span>Rezon rejè:</span> <strong>${escapeHtml(tx.rejectReason)}</strong></div>` : ""}
          </div>

          <div class="admin-tx-actions">
            ${
              isPending
                ? `
                  <button type="button" class="btn-approve-minit" data-action="approve" data-id="${escapeHtml(tx.id)}" ${busy ? "disabled" : ""}>
                    ${busy ? "N ap trete..." : "Apwouve & Kredite"}
                  </button>
                  <button type="button" class="btn-reject-minit" data-action="reject" data-id="${escapeHtml(tx.id)}" ${busy ? "disabled" : ""}>
                    Rejte
                  </button>
                `
                : ""
            }
            <button type="button" class="btn-delete-minit" data-action="delete" data-id="${escapeHtml(tx.id)}" ${busy ? "disabled" : ""}>
              Efase
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function syncFilterButtonsUI() {
  document.querySelectorAll("[data-minit-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.minitFilter === currentFilter);
  });
}

function renderMinuteView() {
  const usersList = buildUsersSummary();
  updateStatsUI(usersList.length);

  if (selectedUserUid) {
    const stillExists = allMinuteTransactions.some((t) => (t.uid || "unknown") === selectedUserUid);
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

function openUserDetailPage(uid) {
  selectedUserUid = uid;
  currentFilter = "all";
  renderMinuteView();
}

function backToUsersList() {
  selectedUserUid = null;
  currentFilter = "all";
  renderMinuteView();
}

async function approveMinuteTransaction(txId) {
  const tx = allMinuteTransactions.find((item) => item.id === txId);
  if (!tx || !tx.uid) {
    notifyAdmin("Tranzaksyon an pa gen UID itilizatè ki valab.", "error");
    return;
  }

  const netToCredit = Math.round((Number(tx.netAmount) || 0) * 100) / 100;
  if (netToCredit <= 0) {
    notifyAdmin("Montan nèt la pa valab.", "error");
    return;
  }

  processingTxId = txId;
  renderMinuteView();

  try {
    const txRef = ref(rtdb, `transactions/${txId}`);
    let alreadyProcessed = false;

    await runTransaction(txRef, (currentTx) => {
      if (!currentTx) return currentTx;
      const st = normalizeStatus(currentTx.status);
      if (st === "approved") {
        alreadyProcessed = true;
        return currentTx;
      }
      return {
        ...currentTx,
        status: "approved",
        approvedAt: new Date().toISOString(),
        approvedBy: auth.currentUser?.uid || "admin"
      };
    });

    if (alreadyProcessed) {
      notifyAdmin("Tranzaksyon sa a te deja apwouve.", "warning");
      return;
    }

    const userBalanceRef = ref(rtdb, `users/${tx.uid}/balance`);
    await runTransaction(userBalanceRef, (currentBal) => {
      const prev = Number(currentBal) || 0;
      return Math.round((prev + netToCredit) * 100) / 100;
    });

    const userSnap = await get(ref(rtdb, `users/${tx.uid}`));
    if (userSnap.exists()) {
      const uData = userSnap.val() || {};
      const bonusPct = Number(window.__SITE_CONTROL__?.referralBonusPercent ?? 0);
      if (
        uData.referredBy &&
        uData.firstApprovedTxDone !== true &&
        uData.referralBonusClaimed !== true &&
        bonusPct > 0
      ) {
        const bonusAmt = Math.round(((netToCredit * bonusPct) / 100) * 100) / 100;
        if (bonusAmt > 0) {
          await runTransaction(ref(rtdb, `users/${uData.referredBy}/referralBonusBalance`), (curBonus) => {
            return Math.round(((Number(curBonus) || 0) + bonusAmt) * 100) / 100;
          });
          await update(ref(rtdb, `users/${tx.uid}`), {
            firstApprovedTxDone: true,
            referralBonusClaimed: true
          });
        }
      }
    }

    notifyAdmin(`Demann ${txId} apwouve epi ${formatHtg(netToCredit)} kredite sou balans itilizatè a.`, "success");
  } catch (err) {
    console.error("Erè pandan apwobasyon echanj minit:", err);
    notifyAdmin("Erè pandan apwobasyon an: " + (err?.message || "enkoni"), "error");
  } finally {
    processingTxId = null;
    renderMinuteView();
  }
}

function openRejectModal(txId) {
  pendingRejectTxId = txId;
  const modal = document.getElementById("admin-reject-minit-modal");
  const input = document.getElementById("admin-reject-reason-input");
  if (input) {
    input.value = "";
    setTimeout(() => input.focus(), 40);
  }
  if (modal) modal.classList.remove("hidden");
}

function closeRejectModal() {
  pendingRejectTxId = null;
  const modal = document.getElementById("admin-reject-minit-modal");
  if (modal) modal.classList.add("hidden");
}

async function confirmRejectMinuteTransaction() {
  const txId = pendingRejectTxId;
  if (!txId || processingTxId) return;

  const input = document.getElementById("admin-reject-reason-input");
  const reasonText = (input ? input.value : "").trim() || "Rejte pa administratè a";

  closeRejectModal();
  processingTxId = txId;
  renderMinuteView();

  try {
    await update(ref(rtdb, `transactions/${txId}`), {
      status: "rejected",
      rejectReason: reasonText,
      rejectedAt: new Date().toISOString(),
      rejectedBy: auth.currentUser?.uid || "admin"
    });
    notifyAdmin(`Demann ${txId} rejte.`, "info");
  } catch (err) {
    console.error("Erè pandan rejè demann lan:", err);
    notifyAdmin("Pa t kapab rejte demann lan: " + (err?.message || "enkoni"), "error");
  } finally {
    processingTxId = null;
    renderMinuteView();
  }
}

async function deleteMinuteTransaction(txId) {
  if (!confirm(`Èske w sèten ou vle efase tranzaksyon ${txId} nèt?`)) return;

  processingTxId = txId;
  renderMinuteView();

  try {
    await remove(ref(rtdb, `transactions/${txId}`));
    notifyAdmin(`Tranzaksyon ${txId} efase.`, "success");
  } catch (err) {
    console.error("Erè pandan sipresyon tranzaksyon an:", err);
    notifyAdmin("Pa t kapab efase tranzaksyon an: " + (err?.message || "enkoni"), "error");
  } finally {
    processingTxId = null;
    renderMinuteView();
  }
}

function detachMinuteListeners() {
  if (typeof unsubUsers === "function") {
    unsubUsers();
    unsubUsers = null;
  }
  if (typeof unsubTx === "function") {
    unsubTx();
    unsubTx = null;
  }
  activeListenersUid = null;
}

function listenToUsersProfiles() {
  unsubUsers = onValue(
    ref(rtdb, "users"),
    (snapshot) => {
      const nextMap = {};
      if (snapshot.exists()) {
        snapshot.forEach((child) => {
          nextMap[child.key] = child.val() || {};
        });
      }
      usersProfileMap = nextMap;
      renderMinuteView();
    },
    (err) => {
      if (err?.code !== "PERMISSION_DENIED") {
        console.warn("[Échanj Plus Admin Minit] users listener warning:", err?.message || err);
      }
    }
  );
}

function listenToMinuteTransactions() {
  unsubTx = onValue(
    ref(rtdb, "transactions"),
    (snapshot) => {
      const list = [];
      if (snapshot.exists()) {
        snapshot.forEach((child) => {
          const val = child.val() || {};
          if (val.type === "echanj_minit") {
            list.push({
              id: child.key,
              ...val
            });
          }
        });
      }

      list.sort((a, b) => {
        const aPend = normalizeStatus(a.status) === "pending";
        const bPend = normalizeStatus(b.status) === "pending";
        if (aPend !== bPend) return aPend ? -1 : 1;
        return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
      });

      allMinuteTransactions = list;
      renderMinuteView();
    },
    (err) => {
      if (err?.code !== "PERMISSION_DENIED") {
        console.warn("[Échanj Plus Admin Minit] transactions listener warning:", err?.message || err);
      }
    }
  );
}

function bindAdminMinuteEvents() {
  if (isInitialized) return;
  isInitialized = true;

  document.querySelectorAll("[data-minit-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.dataset.minitFilter || "all";
      renderMinuteView();
    });
  });

  const searchInput =
    document.getElementById("admin-minit-search-input") ||
    document.getElementById("admin-minit-search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      currentSearch = e.target.value.trim();
      renderMinuteView();
    });
  }

  const clearSearchBtn = document.getElementById("btn-clear-minit-search");
  if (clearSearchBtn && searchInput) {
    clearSearchBtn.addEventListener("click", () => {
      searchInput.value = "";
      currentSearch = "";
      renderMinuteView();
    });
  }

  const usersViewEl = document.getElementById("admin-minit-users-view");
  if (usersViewEl) {
    usersViewEl.addEventListener("click", (e) => {
      const userCard = e.target.closest("[data-open-user]");
      if (!userCard) return;
      const uid = userCard.dataset.openUser;
      if (uid) openUserDetailPage(uid);
    });
  }

  const backBtn = document.getElementById("btn-back-to-minit-users");
  if (backBtn) {
    backBtn.addEventListener("click", backToUsersList);
  }

  const listEl = document.getElementById("admin-echanj-minit-list");
  if (listEl) {
    listEl.addEventListener("click", async (e) => {
      const actionBtn = e.target.closest("button[data-action][data-id]");
      if (!actionBtn) return;

      const action = actionBtn.dataset.action;
      const txId = actionBtn.dataset.id;
      if (!txId || processingTxId) return;

      if (action === "approve") await approveMinuteTransaction(txId);
      if (action === "reject") openRejectModal(txId);
      if (action === "delete") await deleteMinuteTransaction(txId);
    });
  }

  document.getElementById("btn-close-reject-minit")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-cancel-reject-minit")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-confirm-reject-minit")?.addEventListener("click", confirmRejectMinuteTransaction);
}

async function initAdminMinuteExchangeForUser(user) {
  bindAdminMinuteEvents();

  if (!user?.uid) {
    detachMinuteListeners();
    allMinuteTransactions = [];
    usersProfileMap = {};
    selectedUserUid = null;
    renderMinuteView();
    return;
  }

  if (activeListenersUid === user.uid) return;
  detachMinuteListeners();

  try {
    await user.getIdToken(false);
    const roleSnap = await get(ref(rtdb, `users/${user.uid}/role`));
    const role = roleSnap.exists() ? String(roleSnap.val() || "") : "";
    if (role !== "admin") {
      return;
    }

    activeListenersUid = user.uid;
    listenToUsersProfiles();
    listenToMinuteTransactions();
  } catch (err) {
    if (err?.code !== "PERMISSION_DENIED") {
      console.warn("[Échanj Plus Admin Minit] role check warning:", err?.message || err);
    }
  }
}

onAuthStateChanged(auth, (user) => {
  initAdminMinuteExchangeForUser(user);
});
