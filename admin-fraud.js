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
