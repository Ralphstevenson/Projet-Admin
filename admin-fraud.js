import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  update,
  remove
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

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

let fraudAlertsList = [];
let usersMap = {};
let activeFilter = "all"; // "all" | "open" | "resolved" | "blocked_users"
let searchTerm = "";
let busyId = null;
let fraudInitialized = false;

function formatFraudDate(val) {
  if (!val) return "--";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return `${d.toLocaleDateString("fr-FR")} ${d.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

function isUserBlocked(uData = {}) {
  return Boolean(
    uData.fraudBlocked === true ||
    uData.isBlocked === true ||
    uData.blocked === true ||
    String(uData.accountStatus || "").toLowerCase() === "blocked"
  );
}

function getUserLabel(uid) {
  const u = usersMap[uid] || {};
  return u.fullName || u.name || u.displayName || u.phone || u.email || `UID: ${uid || "--"}`;
}

function getAlertReasonLabel(alert) {
  const ctx = String(alert.context || alert.type || "").toLowerCase();
  if (alert.reason) return String(alert.reason);
  if (ctx.includes("exceeded") || ctx.includes("limit")) {
    return `Montan depase limit (${alert.amount ?? "--"} / Max: ${alert.limit ?? "--"})`;
  }
  if (ctx.includes("pin")) {
    return "Plizyè tantativ PIN ki pa kòrèk";
  }
  return alert.context || alert.type || "Aktivite sispèk detekte";
}

function updateFraudStats() {
  const openCount = fraudAlertsList.filter((a) => String(a.status || "open").toLowerCase() !== "resolved").length;
  const blockedCount = Object.values(usersMap).filter((u) => isUserBlocked(u)).length;

  const totalEl = document.getElementById("admin-fraud-total-alerts");
  const openEl = document.getElementById("admin-fraud-open-alerts");
  const blockedEl = document.getElementById("admin-fraud-blocked-users");

  if (totalEl) totalEl.textContent = String(fraudAlertsList.length);
  if (openEl) openEl.textContent = String(openCount);
  if (blockedEl) blockedEl.textContent = String(blockedCount);
}

function renderBlockedUsersCards() {
  const listEl = document.getElementById("admin-fraud-list");
  if (!listEl) return;

  const q = searchTerm.trim().toLowerCase();
  const blockedEntries = Object.entries(usersMap)
    .filter(([, uData]) => isUserBlocked(uData))
    .filter(([uid, uData]) => {
      if (!q) return true;
      const hay = [uid, uData.fullName, uData.name, uData.phone, uData.email, uData.fraudReason]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

  if (blockedEntries.length === 0) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn kont ki bloke pou kounye a.</div>`;
    return;
  }

  listEl.innerHTML = blockedEntries
    .map(([uid, uData]) => {
      const busy = busyId === uid;
      return `
        <div class="admin-fraud-card blocked">
          <div class="admin-fraud-top">
            <div>
              <strong>${getUserLabel(uid)}</strong>
              <div class="admin-fraud-uid">UID: <code>${uid}</code></div>
            </div>
            <span class="admin-fraud-badge badge-blocked">BLOKE</span>
          </div>

          <div class="admin-fraud-body">
            <div><span>Telefòn:</span> <strong>${uData.phone || "--"}</strong></div>
            <div><span>Rezon blokaj:</span> <strong>${uData.fraudReason || uData.blockReason || "Sekirite / Fwod"}</strong></div>
            <div><span>Dat blokaj:</span> <strong>${formatFraudDate(uData.fraudBlockedAt || uData.blockedAt)}</strong></div>
          </div>

          <div class="admin-fraud-actions">
            <button type="button" class="btn-unblock-fraud" data-fraud-action="unblock" data-uid="${uid}" ${busy ? "disabled" : ""}>
              ${busy ? "N ap debloke..." : "Debloke Kont Lan"}
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderFraudAlerts() {
  updateFraudStats();

  if (activeFilter === "blocked_users") {
    renderBlockedUsersCards();
    return;
  }

  const listEl = document.getElementById("admin-fraud-list");
  if (!listEl) return;

  const q = searchTerm.trim().toLowerCase();

  const filtered = fraudAlertsList.filter((alert) => {
    const isResolved = String(alert.status || "open").toLowerCase() === "resolved";
    if (activeFilter === "open" && isResolved) return false;
    if (activeFilter === "resolved" && !isResolved) return false;

    if (!q) return true;
    const uid = alert.uid || alert.userId || "";
    const hay = [
      alert.id,
      uid,
      getUserLabel(uid),
      alert.context,
      alert.type,
      alert.reason,
      alert.rezo,
      alert.amount,
      alert.status
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn alèt fwod pou filtè sa a.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((alert) => {
      const uid = alert.uid || alert.userId || "";
      const isResolved = String(alert.status || "open").toLowerCase() === "resolved";
      const userBlocked = uid ? isUserBlocked(usersMap[uid] || {}) : false;
      const busy = busyId === alert.id || (uid && busyId === uid);
      const reasonText = getAlertReasonLabel(alert);

      return `
        <div class="admin-fraud-card ${isResolved ? "resolved" : "open"}">
          <div class="admin-fraud-top">
            <div>
              <strong>${getUserLabel(uid)}</strong>
              <div class="admin-fraud-uid">
                Alèt ID: <code>${alert.id}</code> • <span>${formatFraudDate(alert.createdAt || alert.timestamp)}</span>
              </div>
            </div>
            <span class="admin-fraud-badge ${isResolved ? "badge-resolved" : "badge-open"}">
              ${isResolved ? "REZOUD" : "OUVÈ"}
            </span>
          </div>

          <div class="admin-fraud-body">
            <div><span>Motif / Rezon:</span> <strong class="highlight-warn">${reasonText}</strong></div>
            <div><span>Kontèks:</span> <code>${alert.context || alert.type || "--"}</code></div>
            ${alert.rezo ? `<div><span>Rezo:</span> <strong>${String(alert.rezo).toUpperCase()}</strong></div>` : ""}
            ${alert.amount !== undefined ? `<div><span>Montan:</span> <strong>${alert.amount} HTG</strong></div>` : ""}
            <div><span>Estati Kont:</span> <strong>${userBlocked ? "🔴 Bloke" : "🟢 Aktif"}</strong></div>
            <div><span>UID:</span> <code>${uid || "--"}</code></div>
          </div>

          <div class="admin-fraud-actions">
            ${
              !isResolved
                ? `<button type="button" class="btn-resolve-fraud" data-fraud-action="resolve" data-id="${alert.id}" ${busy ? "disabled" : ""}>Make Rezoud</button>`
                : ""
            }
            ${
              uid
                ? userBlocked
                  ? `<button type="button" class="btn-unblock-fraud" data-fraud-action="unblock" data-uid="${uid}" ${busy ? "disabled" : ""}>Debloke Kont</button>`
                  : `<button type="button" class="btn-block-fraud" data-fraud-action="block" data-uid="${uid}" data-reason="${encodeURIComponent(reasonText)}" ${busy ? "disabled" : ""}>Bloke Kont</button>`
                : ""
            }
            <button type="button" class="btn-delete-fraud" data-fraud-action="delete" data-id="${alert.id}" ${busy ? "disabled" : ""}>
              Efase
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function handleFraudAction(btn) {
  const action = btn.dataset.fraudAction;
  const alertId = btn.dataset.id || "";
  const uid = btn.dataset.uid || "";
  if (!action || busyId) return;

  if (action === "resolve" && alertId) {
    busyId = alertId;
    renderFraudAlerts();
    try {
      await update(ref(rtdb, `fraudAlerts/${alertId}`), {
        status: "resolved",
        resolvedAt: new Date().toISOString(),
        resolvedBy: auth.currentUser?.uid || "admin"
      });
    } catch (err) {
      alert("Pa t ka make alèt la kòm rezoud: " + err.message);
    } finally {
      busyId = null;
      renderFraudAlerts();
    }
    return;
  }

  if (action === "block" && uid) {
    const defaultReason = decodeURIComponent(btn.dataset.reason || "Aktivite fwod / sekirite");
    const reasonInput = prompt("Antre rezon blokaj kont lan:", defaultReason);
    if (reasonInput === null) return;

    busyId = uid;
    renderFraudAlerts();
    try {
      await update(ref(rtdb, `users/${uid}`), {
        fraudBlocked: true,
        isBlocked: true,
        blocked: true,
        accountStatus: "blocked",
        fraudReason: reasonInput.trim() || defaultReason,
        fraudBlockedAt: new Date().toISOString(),
        blockedBy: auth.currentUser?.uid || "admin"
      });
      if (alertId) {
        await update(ref(rtdb, `fraudAlerts/${alertId}`), {
          status: "resolved",
          resolvedAt: new Date().toISOString()
        });
      }
      alert(`Kont itilizatè ${uid} bloke avèk siksè.`);
    } catch (err) {
      alert("Pa t ka bloke kont lan: " + err.message);
    } finally {
      busyId = null;
      renderFraudAlerts();
    }
    return;
  }

  if (action === "unblock" && uid) {
    if (!confirm(`Èske w vle debloke kont ${uid} epi reyinisyalize tantativ echwe l yo?`)) return;

    busyId = uid;
    renderFraudAlerts();
    try {
      await update(ref(rtdb, `users/${uid}`), {
        fraudBlocked: false,
        isBlocked: false,
        blocked: false,
        accountStatus: "active",
        failedPinAttempts: 0,
        unblockedAt: new Date().toISOString(),
        unblockedBy: auth.currentUser?.uid || "admin"
      });
      alert(`Kont ${uid} debloke.`);
    } catch (err) {
      alert("Pa t ka debloke kont lan: " + err.message);
    } finally {
      busyId = null;
      renderFraudAlerts();
    }
    return;
  }

  if (action === "delete" && alertId) {
    if (!confirm("Èske w sèten ou vle efase alèt fwod sa a?")) return;
    busyId = alertId;
    renderFraudAlerts();
    try {
      await remove(ref(rtdb, `fraudAlerts/${alertId}`));
    } catch (err) {
      alert("Pa t ka efase alèt la: " + err.message);
    } finally {
      busyId = null;
      renderFraudAlerts();
    }
  }
}

function listenToFraudData() {
  onValue(ref(rtdb, "users"), (snap) => {
    const next = {};
    if (snap.exists()) {
      snap.forEach((child) => {
        next[child.key] = child.val() || {};
      });
    }
    usersMap = next;
    renderFraudAlerts();
  });

  onValue(ref(rtdb, "fraudAlerts"), (snap) => {
    const list = [];
    if (snap.exists()) {
      snap.forEach((child) => {
        list.push({
          id: child.key,
          ...(child.val() || {})
        });
      });
    }
    list.sort((a, b) => String(b.createdAt || b.timestamp || "").localeCompare(String(a.createdAt || a.timestamp || "")));
    fraudAlertsList = list;
    renderFraudAlerts();
  });
}

function initAdminFraudSection() {
  if (fraudInitialized) return;
  fraudInitialized = true;

  document.querySelectorAll("[data-fraud-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeFilter = btn.dataset.fraudFilter || "all";
      document.querySelectorAll("[data-fraud-filter]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderFraudAlerts();
    });
  });

  const searchInp = document.getElementById("admin-fraud-search");
  if (searchInp) {
    searchInp.addEventListener("input", (e) => {
      searchTerm = e.target.value || "";
      renderFraudAlerts();
    });
  }

  document.getElementById("btn-clear-fraud-search")?.addEventListener("click", () => {
    if (searchInp) searchInp.value = "";
    searchTerm = "";
    renderFraudAlerts();
  });

  document.getElementById("admin-fraud-list")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-fraud-action]");
    if (btn) handleFraudAction(btn);
  });

  listenToFraudData();
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    initAdminFraudSection();
  }
});
```[cite: 9]

---

### 2. `retre.js`

```javascript
import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  update,
  remove
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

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
```[cite: 10]

### Ti verifikasyon rapid
* Asire w fichye a rele `retre.js` (pa `retre (4).js`) pou `index.html` jwenn li ak `./retre.js`[cite: 11].
* Si w gen lòt modil ki toujou ap rele `getDatabase(app)` san URL (tankou `operator-fees.js` oswa `onoff.js`), aplike menm `resolveDb` la sou yo tou[cite: 11].
