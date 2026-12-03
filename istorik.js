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
let allTransactions = [];
let usersProfileMap = {};

let activeTab = "tout"; // "tout" | "retre" | "echanj" | "usdt" | "echwe"
let statusFilter = "all"; // "all" | "pending" | "approved" | "rejected"
let dateFilter = "";
let searchQuery = "";

let processingKey = null;
let rejectContext = null; // { id, source: "withdrawals" | "transactions" }
let isInitialized = false;

function toNumber(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function formatHtg(val) {
  return `${toNumber(val).toLocaleString("en-US", {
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

function formatDateTime(ts) {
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
  if (["approved", "valide", "validated", "success", "approuvé", "approuve"].includes(s)) {
    return "approved";
  }
  if (["rejected", "rejete", "rejeté", "failed", "echwe"].includes(s)) {
    return "rejected";
  }
  return "pending";
}

function getStatusBadge(status) {
  const st = normalizeStatus(status);
  if (st === "approved") return { key: "approved", label: "Apwouve", color: "#00e676" };
  if (st === "rejected") return { key: "rejected", label: "Rejte", color: "#ef4444" };
  return { key: "pending", label: "An atant", color: "#f59e0b" };
}

function isUsdtRecord(tx) {
  return Boolean(tx && String(tx.type || "").toLowerCase().trim() === "usdt_exchange");
}

function isWithdrawRecord(tx) {
  const t = String(tx?.type || "").toLowerCase().trim();
  return t === "retrait" || t === "retre" || t === "withdrawal" || tx?._source === "withdrawals";
}

function isExchangeRecord(tx) {
  const t = String(tx?.type || "").toLowerCase().trim();
  return !isUsdtRecord(tx) && !isWithdrawRecord(tx) && (t === "echanj_minit" || t === "echanj" || t === "exchange" || t === "depot" || t === "deposit");
}

function getRecordHtgValue(tx) {
  if (tx?.totalHtg !== undefined && tx?.totalHtg !== null && !Number.isNaN(Number(tx.totalHtg))) {
    return toNumber(tx.totalHtg);
  }
  return toNumber(tx?.amount);
}

function getUserName(uid, fallbackHolder = "", fallbackPhone = "") {
  const u = usersProfileMap[uid] || {};
  return (
    u.fullName ||
    u.fullname ||
    u.name ||
    u.displayName ||
    fallbackHolder ||
    u.phone ||
    fallbackPhone ||
    `Itilizatè (${String(uid || "").slice(0, 8) || "N/A"})`
  );
}

function getCombinedRecords() {
  const map = new Map();

  allTransactions.forEach((tx) => {
    const key = String(tx.id);
    map.set(key, {
      ...tx,
      _source: "transactions"
    });
  });

  allWithdrawals.forEach((wd) => {
    const key = String(wd.id);
    if (!map.has(key)) {
      map.set(key, {
        ...wd,
        type: wd.type || "Retrè",
        _source: "withdrawals"
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => {
    const aPend = normalizeStatus(a.status) === "pending";
    const bPend = normalizeStatus(b.status) === "pending";
    if (aPend !== bPend) return aPend ? -1 : 1;
    return getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt);
  });
}

function getFilteredRecords(records) {
  return records.filter((tx) => {
    if (activeTab === "retre" && !isWithdrawRecord(tx)) return false;
    if (activeTab === "echanj" && !isExchangeRecord(tx)) return false;
    if (activeTab === "usdt" && !isUsdtRecord(tx)) return false;
    if (activeTab === "echwe" && normalizeStatus(tx.status) !== "rejected") return false;

    const st = normalizeStatus(tx.status);
    if (statusFilter !== "all" && st !== statusFilter) return false;

    if (dateFilter) {
      const ms = getTimestampMs(tx.createdAt);
      if (!ms) return false;
      const isoDay = new Date(ms).toISOString().slice(0, 10);
      if (isoDay !== dateFilter) return false;
    }

    if (searchQuery) {
      const uName = getUserName(tx.uid, tx.receiver, tx.phone);
      const hay = [
        tx.id,
        tx.uid,
        uName,
        tx.type,
        tx.subType,
        tx.method,
        tx.methodKey,
        tx.rezo,
        tx.network,
        tx.phone,
        tx.userPhone,
        tx.receiver,
        tx.txHash,
        tx.mobileMoneyTxId,
        tx.receivingWalletAddress,
        tx.target,
        tx.status,
        tx.rejectReason
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!hay.includes(searchQuery)) return false;
    }

    return true;
  });
}

function updateStats(records) {
  const totalCount = records.length;
  const pendingCount = records.filter((t) => normalizeStatus(t.status) === "pending").length;
  const failedCount = records.filter((t) => normalizeStatus(t.status) === "rejected").length;
  const approvedHtg = records
    .filter((t) => normalizeStatus(t.status) === "approved")
    .reduce((sum, t) => sum + getRecordHtgValue(t), 0);

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt("admin-ist-total-count", String(totalCount));
  setTxt("admin-ist-pending-count", String(pendingCount));
  setTxt("admin-ist-approved-htg", formatHtg(approvedHtg));
  setTxt("admin-ist-failed-count", String(failedCount));
}

function renderAdminIstorik() {
  const listEl = document.getElementById("admin-istorik-list");
  if (!listEl) return;

  const combined = getCombinedRecords();
  updateStats(combined);

  const filtered = getFilteredRecords(combined);

  if (!filtered.length) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn tranzaksyon ki koresponn ak filtè sa yo.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((tx) => {
      const badge = getStatusBadge(tx.status);
      const isPending = badge.key === "pending";
      const busy = processingKey === tx.id;
      const clientName = getUserName(tx.uid, tx.receiver, tx.phone);
      const methodLabel = isUsdtRecord(tx)
        ? `USDT (${tx.network || "BEP20"})`
        : tx.method || tx.rezo || tx.type || "Tranzaksyon";
      const contactInfo = tx.phone || tx.userPhone || tx.target || tx.txHash || "--";
      const htgVal = getRecordHtgValue(tx);
      const usdtPart = isUsdtRecord(tx)
        ? ` • <strong>${toNumber(tx.netUsdt || tx.amountUsdt).toFixed(4)} USDT</strong>`
        : "";

      return `
        <div class="admin-tx-card status-${badge.key}" data-tx-id="${tx.id}">
          <div class="admin-tx-top">
            <div>
              <strong>${methodLabel}</strong> • <span>${formatDateTime(tx.createdAt)}</span>
              <div class="admin-tx-id">ID: <code>${tx.id}</code> • Kliyan: <strong>${clientName}</strong></div>
            </div>
            <span class="admin-tx-badge" style="background:${badge.color};color:#06131c;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;">
              ${badge.label}
            </span>
          </div>

          <div class="admin-tx-body">
            <div><span>Montan:</span> <strong class="highlight-green">${formatHtg(htgVal)}</strong>${usdtPart}</div>
            <div><span>Kont / Ref:</span> <strong>${contactInfo}</strong></div>
            <div><span>Titulè:</span> <strong>${tx.receiver || "--"}</strong></div>
            <div><span>UID:</span> <code>${tx.uid || "--"}</code></div>
            ${tx.rejectReason ? `<div class="reject-note"><span>Rezon rejè:</span> <strong>${tx.rejectReason}</strong></div>` : ""}
          </div>

          <div class="admin-tx-actions">
            <button type="button" class="btn-secondary" data-ist-action="detail" data-id="${tx.id}" data-source="${tx._source}">
              <i class="fas fa-eye"></i> Detay
            </button>
            ${
              isPending
                ? `
                  <button type="button" class="btn-approve-minit" data-ist-action="approve" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
                    ${busy ? "N ap trete..." : "Apwouve"}
                  </button>
                  <button type="button" class="btn-reject-minit" data-ist-action="reject" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
                    Rejte
                  </button>
                `
                : ""
            }
            <button type="button" class="btn-delete-minit" data-ist-action="delete" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
              Efase
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function openDetailModal(txId, source) {
  const records = getCombinedRecords();
  const tx = records.find((r) => String(r.id) === String(txId) && (!source || r._source === source))
    || records.find((r) => String(r.id) === String(txId));
  if (!tx) return;

  const badge = getStatusBadge(tx.status);
  const clientName = getUserName(tx.uid, tx.receiver, tx.phone);
  const bodyEl = document.getElementById("admin-ist-detail-body");
  if (!bodyEl) return;

  bodyEl.innerHTML = `
    <div class="receipt-grid" style="display:grid;gap:8px;font-size:14px;">
      <div><strong>ID Tranzaksyon:</strong> <code>${tx.id}</code></div>
      <div><strong>Koleksyon / Nœud:</strong> ${tx._source || "withdrawals"}</div>
      <div><strong>Estati:</strong> <span style="color:${badge.color};font-weight:700;">${badge.label}</span></div>
      <div><strong>Kliyan:</strong> ${clientName}</div>
      <div><strong>UID:</strong> <code>${tx.uid || "--"}</code></div>
      <div><strong>Tip / Metòd:</strong> ${tx.method || tx.rezo || tx.type || "--"}</div>
      <div><strong>Montan HTG:</strong> ${formatHtg(getRecordHtgValue(tx))}</div>
      ${isUsdtRecord(tx) ? `<div><strong>Montan USDT Nèt:</strong> ${toNumber(tx.netUsdt || tx.amountUsdt).toFixed(6)} USDT (${tx.network || "BEP20"})</div>` : ""}
      <div><strong>Nimewo / Referans:</strong> ${tx.phone || tx.userPhone || tx.target || tx.txHash || "--"}</div>
      <div><strong>Titulè Kont:</strong> ${tx.receiver || "--"}</div>
      <div><strong>Dat &amp; Lè:</strong> ${formatDateTime(tx.createdAt)}</div>
      ${tx.rejectReason ? `<div><strong>Rezon Rejè:</strong> ${tx.rejectReason}</div>` : ""}
    </div>
  `;

  document.getElementById("admin-ist-detail-modal")?.classList.remove("hidden");
}

function closeDetailModal() {
  document.getElementById("admin-ist-detail-modal")?.classList.add("hidden");
}

function openRejectModal(txId, source) {
  rejectContext = { id: txId, source: source || "withdrawals" };
  const inp = document.getElementById("admin-ist-reject-reason");
  if (inp) {
    inp.value = "";
    setTimeout(() => inp.focus(), 40);
  }
  document.getElementById("admin-ist-reject-modal")?.classList.remove("hidden");
}

function closeRejectModal() {
  rejectContext = null;
  document.getElementById("admin-ist-reject-modal")?.classList.add("hidden");
}

async function approveRecord(txId, source) {
  if (!txId || processingKey) return;
  processingKey = txId;
  renderAdminIstorik();

  const path = `${source || "withdrawals"}/${txId}`;
  try {
    await update(ref(rtdb, path), {
      status: "approved",
      statusLabel: "Approuvé",
      approvedAt: Date.now(),
      approvedBy: auth.currentUser?.uid || "admin"
    });
  } catch (err) {
    console.error("Erè apwobasyon tranzaksyon:", err);
    alert("Pa t kapab apwouve tranzaksyon an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

async function confirmRejectRecord() {
  if (!rejectContext || processingKey) return;
  const { id, source } = rejectContext;
  const reason = (document.getElementById("admin-ist-reject-reason")?.value || "").trim() || "Rejte pa administratè a";

  closeRejectModal();
  processingKey = id;
  renderAdminIstorik();

  const path = `${source || "withdrawals"}/${id}`;
  try {
    await update(ref(rtdb, path), {
      status: "rejected",
      statusLabel: "Rejeté",
      rejectReason: reason,
      rejectedAt: Date.now(),
      rejectedBy: auth.currentUser?.uid || "admin"
    });
  } catch (err) {
    console.error("Erè rejè tranzaksyon:", err);
    alert("Pa t kapab rejte tranzaksyon an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

async function deleteRecord(txId, source) {
  if (!txId || processingKey) return;
  if (!confirm(`Èske w sèten ou vle efase tranzaksyon ${txId} nèt?`)) return;

  processingKey = txId;
  renderAdminIstorik();

  const path = `${source || "withdrawals"}/${txId}`;
  try {
    await remove(ref(rtdb, path));
  } catch (err) {
    console.error("Erè sipresyon tranzaksyon:", err);
    alert("Pa t kapab efase tranzaksyon an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

function exportFilteredReportCsv() {
  const filtered = getFilteredRecords(getCombinedRecords());
  if (!filtered.length) {
    alert("Pa gen okenn tranzaksyon nan lis filtre aktyèl la pou ekspòte.");
    return;
  }

  const headers = [
    "ID",
    "Sous",
    "Estati",
    "Kliyan",
    "UID",
    "Metod_Rezo",
    "Montan_HTG",
    "Kont_Ref",
    "Titile",
    "Dat"
  ];

  const escapeCsv = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;

  const rows = filtered.map((tx) => {
    const badge = getStatusBadge(tx.status);
    return [
      tx.id,
      tx._source || "withdrawals",
      badge.label,
      getUserName(tx.uid, tx.receiver, tx.phone),
      tx.uid || "",
      tx.method || tx.rezo || tx.type || "",
      getRecordHtgValue(tx).toFixed(2),
      tx.phone || tx.userPhone || tx.target || tx.txHash || "",
      tx.receiver || "",
      formatDateTime(tx.createdAt)
    ]
      .map(escapeCsv)
      .join(",");
  });

  const csvContent = "\uFEFF" + [headers.map(escapeCsv).join(","), ...rows].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Istorik-Admin-Echanj-Plus-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function startListeners() {
  onValue(
    ref(rtdb, "users"),
    (snap) => {
      const next = {};
      if (snap.exists()) {
        snap.forEach((child) => {
          next[child.key] = child.val() || {};
        });
      }
      usersProfileMap = next;
      renderAdminIstorik();
    },
    (err) => console.warn("Lekti users pou istorik admin:", err)
  );

  onValue(
    ref(rtdb, "withdrawals"),
    (snap) => {
      const list = [];
      if (snap.exists()) {
        snap.forEach((child) => {
          list.push({ id: child.key, ...(child.val() || {}) });
        });
      }
      allWithdrawals = list;
      renderAdminIstorik();
    },
    (err) => console.warn("Lekti withdrawals pou istorik admin:", err)
  );

  onValue(
    ref(rtdb, "transactions"),
    (snap) => {
      const list = [];
      if (snap.exists()) {
        snap.forEach((child) => {
          list.push({ id: child.key, ...(child.val() || {}) });
        });
      }
      allTransactions = list;
      renderAdminIstorik();
    },
    (err) => console.warn("Lekti transactions pou istorik admin:", err)
  );
}

function initAdminIstorik() {
  if (isInitialized) return;
  isInitialized = true;

  document.querySelectorAll("[data-admin-ist-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.adminIstTab || "tout";
      document.querySelectorAll("[data-admin-ist-tab]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderAdminIstorik();
    });
  });

  document.getElementById("admin-ist-search")?.addEventListener("input", (e) => {
    searchQuery = (e.target.value || "").trim().toLowerCase();
    renderAdminIstorik();
  });

  document.getElementById("admin-ist-date")?.addEventListener("change", (e) => {
    dateFilter = e.target.value || "";
    renderAdminIstorik();
  });

  document.getElementById("admin-ist-status")?.addEventListener("change", (e) => {
    statusFilter = e.target.value || "all";
    renderAdminIstorik();
  });

  document.getElementById("btn-reset-istorik-filters")?.addEventListener("click", () => {
    activeTab = "tout";
    statusFilter = "all";
    dateFilter = "";
    searchQuery = "";

    const searchInp = document.getElementById("admin-ist-search");
    const dateInp = document.getElementById("admin-ist-date");
    const statusSel = document.getElementById("admin-ist-status");
    if (searchInp) searchInp.value = "";
    if (dateInp) dateInp.value = "";
    if (statusSel) statusSel.value = "all";

    document.querySelectorAll("[data-admin-ist-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.adminIstTab === "tout");
    });

    renderAdminIstorik();
  });

  document.getElementById("btn-export-istorik-admin")?.addEventListener("click", exportFilteredReportCsv);

  document.getElementById("admin-istorik-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-ist-action][data-id]");
    if (!btn) return;
    const action = btn.dataset.istAction;
    const txId = btn.dataset.id;
    const source = btn.dataset.source;

    if (action === "detail") openDetailModal(txId, source);
    if (action === "approve") await approveRecord(txId, source);
    if (action === "reject") openRejectModal(txId, source);
    if (action === "delete") await deleteRecord(txId, source);
  });

  document.getElementById("btn-close-ist-detail")?.addEventListener("click", closeDetailModal);
  document.getElementById("btn-close-ist-detail-footer")?.addEventListener("click", closeDetailModal);
  document.getElementById("btn-close-ist-reject")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-cancel-ist-reject")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-confirm-ist-reject")?.addEventListener("click", confirmRejectRecord);

  startListeners();
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    initAdminIstorik();
  }
});
