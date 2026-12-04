import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  onValue,
  update,
  remove,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

let app = null;
let auth = null;
let rtdb = null;
let authUnsubscribe = null;
let initRetryTimer = null;

let allWithdrawals = [];
let allTransactions = [];
let usersProfileMap = {};
let lastDbErrorMsg = "";
let hasReceivedAnySnapshot = false;

let selectedClientUid = null;
let activeTab = "tout";
let statusFilter = "all";
let dateFilter = "";
let searchQuery = "";

let processingKey = null;
let rejectContext = null;
let uiBound = false;
let dbListenersBound = false;

function resolveFirebaseInstances() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;

  if (!app) {
    if (g.__ECHANJ_FIREBASE_APP__) {
      app = g.__ECHANJ_FIREBASE_APP__;
    } else if (g.firebaseApp) {
      app = g.firebaseApp;
    } else if (g.app && typeof g.app.options === "object") {
      app = g.app;
    } else if (getApps().length) {
      app = getApp();
    } else if (g.__ECHANJ_FIREBASE_CONFIG__ && g.__ECHANJ_FIREBASE_CONFIG__.apiKey) {
      app = initializeApp({
        databaseURL: RTDB_URL,
        ...g.__ECHANJ_FIREBASE_CONFIG__
      });
    } else if (g.firebaseConfig && g.firebaseConfig.apiKey) {
      app = initializeApp({
        databaseURL: RTDB_URL,
        ...g.firebaseConfig
      });
    }
  }

  if (app && !auth) {
    try {
      auth = getAuth(app);
    } catch {
      auth = null;
    }
  }

  if (app && !rtdb) {
    try {
      rtdb = g.__ECHANJ_RTDB__ || getDatabase(app, RTDB_URL);
    } catch {
      try {
        rtdb = getDatabase(app);
      } catch {
        rtdb = null;
      }
    }
  }

  return { app, auth, rtdb };
}

function toNumber(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(val) {
  return Math.round(toNumber(val) * 100) / 100;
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
  if (typeof ts === "object" && typeof ts.seconds === "number") return ts.seconds * 1000;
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

function escapeHtmlAttr(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderCopyBtn(label, value) {
  if (!value || value === "--") return "";
  return `
    <button
      type="button"
      class="btn-ist-copy"
      data-ist-copy="${escapeHtmlAttr(value)}"
      title="Kopye ${escapeHtmlAttr(label)}"
    >
      <i class="fas fa-copy"></i> Kopye
    </button>
  `;
}

async function copyTextToClipboard(text, btnEl) {
  const val = String(text || "").trim();
  if (!val || val === "--") return;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(val);
    } else {
      const ta = document.createElement("textarea");
      ta.value = val;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }

    if (btnEl) {
      const prevHtml = btnEl.innerHTML;
      btnEl.classList.add("copied");
      btnEl.innerHTML = `<i class="fas fa-check"></i> Kopye!`;
      setTimeout(() => {
        btnEl.classList.remove("copied");
        btnEl.innerHTML = prevHtml;
      }, 1400);
    }
  } catch {
    alert("Pa t kapab kopye otomatikman. Men valè a:\n" + val);
  }
}

function isUsdtRecord(tx) {
  if (!tx) return false;
  const t = String(tx.type || "").toLowerCase().trim();
  const sub = String(tx.subType || tx.direction || tx.mode || "").toLowerCase().trim();
  const method = String(tx.method || tx.rezo || tx.currency || "").toLowerCase().trim();
  const net = String(tx.network || "").toLowerCase().trim();

  if (
    t === "usdt_exchange" ||
    t.includes("usdt") ||
    sub.includes("usdt") ||
    method.includes("usdt")
  ) {
    return true;
  }
  if (net === "bep20" || net === "trc20" || net === "erc20") {
    return true;
  }
  if (
    tx.netUsdt !== undefined ||
    tx.amountUsdt !== undefined ||
    tx.receivingWalletAddress !== undefined ||
    tx.systemWalletAddress !== undefined
  ) {
    return true;
  }
  return false;
}

function getUsdtRawDirectionText(tx) {
  return `${tx?.subType || ""} ${tx?.direction || ""} ${tx?.mode || ""} ${tx?.type || ""} ${tx?.method || ""}`
    .toLowerCase()
    .trim();
}

// Nan depo.js: subType === "achte" vle di kliyan ap vann USDT bay sistèm nan (li voye TXID).
// subType === "vann" vle di kliyan ap achte USDT nan sistèm nan (li voye ID peman MonCash/NatCash + adrès wallet resepsyon).
function isClientSellingUsdtToSystem(tx) {
  if (tx?.txHash && !tx?.mobileMoneyTxId) return true;
  if (tx?.creditTarget === "echanj_plus_balance") return true;
  const sub = String(tx?.subType || "").toLowerCase().trim();
  if (sub === "achte") return true;
  if (sub === "vann") return false;
  const raw = getUsdtRawDirectionText(tx);
  if (raw.includes("sell") || raw.includes("vann")) return true;
  return false;
}

function isClientBuyingUsdtFromSystem(tx) {
  if (tx?.mobileMoneyTxId || tx?.receivingWalletAddress) return true;
  if (tx?.creditTarget === "external_wallet") return true;
  const sub = String(tx?.subType || "").toLowerCase().trim();
  if (sub === "vann") return true;
  if (sub === "achte") return false;
  const raw = getUsdtRawDirectionText(tx);
  if (raw.includes("buy") || raw.includes("achte")) return true;
  return false;
}

function getUsdtDirectionLabel(tx) {
  if (isClientSellingUsdtToSystem(tx)) return "Vann USDT bay sistèm";
  if (isClientBuyingUsdtFromSystem(tx)) return "Achte USDT nan sistèm";
  return "Operasyon USDT";
}

function getUsdtTokenAmount(tx) {
  if (tx?.netUsdt !== undefined && tx?.netUsdt !== null && !Number.isNaN(Number(tx.netUsdt))) {
    return toNumber(tx.netUsdt);
  }
  if (tx?.amountUsdt !== undefined && tx?.amountUsdt !== null && !Number.isNaN(Number(tx.amountUsdt))) {
    return toNumber(tx.amountUsdt);
  }
  if (tx?.usdtAmount !== undefined && tx?.usdtAmount !== null && !Number.isNaN(Number(tx.usdtAmount))) {
    return toNumber(tx.usdtAmount);
  }
  return 0;
}

function getClientReceivingWallet(tx) {
  return (
    tx?.receivingWalletAddress ||
    tx?.walletAddress ||
    tx?.clientWallet ||
    tx?.address ||
    "--"
  );
}

function getSystemWalletAddress(tx) {
  return (
    tx?.systemWalletAddress ||
    tx?.depositWalletAddress ||
    tx?.adminWalletAddress ||
    tx?.platformWallet ||
    "--"
  );
}

function getMobileMoneyTxId(tx) {
  return (
    tx?.mobileMoneyTxId ||
    tx?.moncashTxId ||
    tx?.natcashTxId ||
    tx?.paymentRef ||
    tx?.reference ||
    tx?.txRef ||
    "--"
  );
}

function getUsdtChainTxHash(tx) {
  return tx?.txHash || tx?.hash || tx?.usdtTxId || "--";
}

// Priyorite verifikasyon pou admin:
// - Lè kliyan vann bay sistèm nan: Hash TXID an premye + tout lòt enfòmasyon yo.
// - Lè kliyan achte nan sistèm nan: ID tranzaksyon MonCash / NatCash an premye + adrès wallet resepsyon + tout lòt enfòmasyon yo.
function renderUsdtSpecificFields(tx) {
  if (!isUsdtRecord(tx)) return "";

  const net = tx.network || "BEP20";
  const chainHash = getUsdtChainTxHash(tx);
  const clientWallet = getClientReceivingWallet(tx);
  const momoTxId = getMobileMoneyTxId(tx);
  const sysWallet = getSystemWalletAddress(tx);
  const grossUsdt = toNumber(tx.amountUsdt || tx.usdtAmount || 0).toFixed(2);
  const netUsdt = getUsdtTokenAmount(tx).toFixed(6);
  const feeUsdt = tx.feeUsdt !== undefined ? toNumber(tx.feeUsdt).toFixed(6) : null;
  const rateHtg = tx.rateHtg !== undefined ? toNumber(tx.rateHtg).toFixed(2) : null;
  const totalHtg = formatHtg(getRecordHtgValue(tx));

  if (isClientSellingUsdtToSystem(tx)) {
    return `
      <div class="ist-usdt-box">
        <div class="ist-usdt-row is-priority">
          <div>
            <strong>⭐ PRIYORITE VERIFIKASYON — Hash Tranzaksyon (TXID):</strong>
            <code class="ist-copy-val">${chainHash}</code>
          </div>
          ${renderCopyBtn("Hash TXID", chainHash)}
        </div>
        <div class="ist-usdt-row">
          <div>
            <span>Rezo:</span> <strong>${net}</strong>
            <span> • Kantite Voye:</span> <strong>${grossUsdt} USDT</strong>
            <span> • Nèt:</span> <strong>${netUsdt} USDT</strong>
            ${feeUsdt !== null ? `<span> • Frè:</span> <strong>${feeUsdt} USDT</strong>` : ""}
          </div>
        </div>
        <div class="ist-usdt-row">
          <div>
            <span>Montan HTG Kliyan Resevwa:</span> <strong class="is-green">${totalHtg}</strong>
            ${rateHtg !== null ? `<span> (To: ${rateHtg} HTG)</span>` : ""}
          </div>
        </div>
        <div class="ist-usdt-row">
          <div>
            <span>Adrès Sistèm Kliyan Voye Sou Li (${net}):</span>
            <code class="ist-copy-val">${sysWallet}</code>
          </div>
          ${renderCopyBtn("Adrès Sistèm nan", sysWallet)}
        </div>
      </div>
    `;
  }

  return `
    <div class="ist-usdt-box">
      <div class="ist-usdt-row is-priority">
        <div>
          <strong>⭐ PRIYORITE VERIFIKASYON — ID Peman MonCash / NatCash:</strong>
          <code class="ist-copy-val">${momoTxId}</code>
        </div>
        ${renderCopyBtn("ID MonCash / NatCash", momoTxId)}
      </div>
      <div class="ist-usdt-row">
        <div>
          <span>Adrès Wallet Resepsyon Kliyan (${net}):</span>
          <code class="ist-copy-val">${clientWallet}</code>
        </div>
        ${renderCopyBtn("Adrès Resepsyon Kliyan", clientWallet)}
      </div>
      <div class="ist-usdt-row">
        <div>
          <span>Rezo:</span> <strong>${net}</strong>
          <span> • Kantite Achte:</span> <strong>${grossUsdt} USDT</strong>
          <span> • USDT Nèt Pou Voye:</span> <strong class="is-green">${netUsdt} USDT</strong>
          ${feeUsdt !== null ? `<span> • Frè:</span> <strong>${feeUsdt} USDT</strong>` : ""}
        </div>
        ${renderCopyBtn("USDT Nèt", netUsdt)}
      </div>
      <div class="ist-usdt-row">
        <div>
          <span>Montan HTG Kliyan Peye:</span> <strong>${totalHtg}</strong>
          ${rateHtg !== null ? `<span> (To: ${rateHtg} HTG)</span>` : ""}
        </div>
      </div>
      ${
        chainHash !== "--"
          ? `<div class="ist-usdt-row">
              <div><span>TXID / Hash:</span> <code class="ist-copy-val">${chainHash}</code></div>
              ${renderCopyBtn("TXID / Hash", chainHash)}
            </div>`
          : ""
      }
    </div>
  `;
}

function getUsdtCreditHtgAmount(txData) {
  if (!txData || !isClientSellingUsdtToSystem(txData)) return 0;
  if (txData.netHtg !== undefined && txData.netHtg !== null && !Number.isNaN(Number(txData.netHtg))) {
    return roundMoney(txData.netHtg);
  }
  if (txData.totalHtg !== undefined && txData.totalHtg !== null && !Number.isNaN(Number(txData.totalHtg))) {
    return roundMoney(txData.totalHtg);
  }
  return roundMoney(txData.amount);
}

function buildUsdtSummary(records) {
  const approvedUsdt = records.filter(
    (tx) => isUsdtRecord(tx) && normalizeStatus(tx.status) === "approved"
  );

  let soldUsdtTotal = 0;
  let soldHtgTotal = 0;
  const soldClientUids = new Set();

  let boughtUsdtTotal = 0;
  let boughtHtgTotal = 0;
  const boughtClientUids = new Set();

  for (const tx of approvedUsdt) {
    const usdtAmt = getUsdtTokenAmount(tx);
    const htgAmt = getRecordHtgValue(tx);
    const uid = tx.uid || "unknown";

    if (isClientSellingUsdtToSystem(tx)) {
      soldUsdtTotal = roundMoney(soldUsdtTotal + usdtAmt);
      soldHtgTotal = roundMoney(soldHtgTotal + htgAmt);
      soldClientUids.add(uid);
    } else if (isClientBuyingUsdtFromSystem(tx)) {
      boughtUsdtTotal = roundMoney(boughtUsdtTotal + usdtAmt);
      boughtHtgTotal = roundMoney(boughtHtgTotal + htgAmt);
      boughtClientUids.add(uid);
    }
  }

  return {
    soldUsdtTotal,
    soldHtgTotal,
    soldClientsCount: soldClientUids.size,
    boughtUsdtTotal,
    boughtHtgTotal,
    boughtClientsCount: boughtClientUids.size
  };
}

function renderUsdtSummaryBanner(records) {
  const s = buildUsdtSummary(records);
  return `
    <div class="ist-usdt-summary">
      <div class="ist-usdt-sum-card sell">
        <span class="ist-usdt-sum-title">USDT Vann Bay Sistèm (Apwouve)</span>
        <strong class="ist-usdt-sum-main">${s.soldUsdtTotal.toFixed(4)} USDT</strong>
        <span class="ist-usdt-sum-sub">Pou kòb: <strong>${formatHtg(s.soldHtgTotal)}</strong> • ${s.soldClientsCount} kliyan</span>
      </div>

      <div class="ist-usdt-sum-card buy">
        <span class="ist-usdt-sum-title">USDT Achte Pa Kliyan (Apwouve)</span>
        <strong class="ist-usdt-sum-main">${s.boughtUsdtTotal.toFixed(4)} USDT</strong>
        <span class="ist-usdt-sum-sub">Pou kòb: <strong>${formatHtg(s.boughtHtgTotal)}</strong> • ${s.boughtClientsCount} moun ki achte</span>
      </div>
    </div>
  `;
}

function isWithdrawRecord(tx) {
  const t = String(tx?.type || "").toLowerCase().trim();
  return t === "retrait" || t === "retre" || t === "withdrawal" || tx?._source === "withdrawals";
}

function isExchangeRecord(tx) {
  const t = String(tx?.type || "").toLowerCase().trim();
  return (
    !isUsdtRecord(tx) &&
    !isWithdrawRecord(tx) &&
    ["echanj_minit", "echanj", "exchange", "depot", "deposit"].includes(t)
  );
}

function getRecordHtgValue(tx) {
  if (tx?.totalHtg !== undefined && tx?.totalHtg !== null && !Number.isNaN(Number(tx.totalHtg))) {
    return toNumber(tx.totalHtg);
  }
  return toNumber(tx?.amount);
}

function getClientName(uid, fallbackHolder = "", fallbackPhone = "") {
  const u = usersProfileMap[uid] || {};
  return (
    u.fullName ||
    u.fullname ||
    u.name ||
    u.displayName ||
    fallbackHolder ||
    u.phone ||
    fallbackPhone ||
    `Kliyan (${String(uid || "").slice(0, 8) || "N/A"})`
  );
}

function getClientSubInfo(uid, fallbackPhone = "") {
  const u = usersProfileMap[uid] || {};
  const parts = [];
  const phone = u.phone || u.telephone || fallbackPhone;
  if (phone) parts.push(phone);
  if (u.email) parts.push(u.email);
  if (uid) parts.push(`UID: ${uid}`);
  return parts.join(" • ");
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

function matchesCommonFilters(tx) {
  const st = normalizeStatus(tx.status);
  if (statusFilter !== "all" && st !== statusFilter) return false;

  if (dateFilter) {
    const ms = getTimestampMs(tx.createdAt);
    if (!ms) return false;
    const isoDay = new Date(ms).toISOString().slice(0, 10);
    if (isoDay !== dateFilter) return false;
  }

  if (searchQuery) {
    const uName = getClientName(tx.uid, tx.receiver, tx.phone);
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
      tx.ussdSent,
      tx.txHash,
      tx.mobileMoneyTxId,
      tx.receivingWalletAddress,
      tx.systemWalletAddress,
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
}

function matchesTabFilter(tx, tab) {
  if (tab === "retre") return isWithdrawRecord(tx);
  if (tab === "echanj") return isExchangeRecord(tx);
  if (tab === "usdt") return isUsdtRecord(tx);
  if (tab === "echwe") return normalizeStatus(tx.status) === "rejected";
  return true;
}

function buildClientsSummary(records) {
  const map = new Map();

  for (const tx of records) {
    const uid = tx.uid || "unknown";
    if (!map.has(uid)) {
      map.set(uid, {
        uid,
        name: getClientName(uid, tx.receiver, tx.phone),
        subInfo: getClientSubInfo(uid, tx.phone),
        totalCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        totalVolume: 0,
        lastMs: 0,
        items: []
      });
    }

    const entry = map.get(uid);
    const st = normalizeStatus(tx.status);
    entry.totalCount += 1;
    entry.totalVolume += getRecordHtgValue(tx);

    if (st === "pending") entry.pendingCount += 1;
    else if (st === "approved") entry.approvedCount += 1;
    else if (st === "rejected") entry.rejectedCount += 1;

    const ms = getTimestampMs(tx.createdAt);
    if (ms > entry.lastMs) entry.lastMs = ms;

    entry.items.push(tx);
  }

  const list = Array.from(map.values()).filter((client) => {
    const matchingItems = client.items.filter((tx) => matchesCommonFilters(tx));
    if (matchingItems.length === 0) return false;
    client.filteredCount = matchingItems.length;
    return true;
  });

  list.sort((a, b) => {
    if (a.pendingCount > 0 && b.pendingCount === 0) return -1;
    if (b.pendingCount > 0 && a.pendingCount === 0) return 1;
    return b.lastMs - a.lastMs;
  });

  return list;
}

function updateStats(records, clientsCount) {
  const totalCount = records.length;
  const pendingCount = records.filter((t) => normalizeStatus(t.status) === "pending").length;
  const approvedHtg = records
    .filter((t) => normalizeStatus(t.status) === "approved")
    .reduce((sum, t) => sum + getRecordHtgValue(t), 0);

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt("admin-ist-clients-count", String(clientsCount));
  setTxt("admin-ist-total-count", String(totalCount));
  setTxt("admin-ist-pending-count", String(pendingCount));
  setTxt("admin-ist-approved-htg", formatHtg(approvedHtg));
}

function renderClientsListView(clientsList, allRecords = []) {
  const clientsView = document.getElementById("admin-ist-clients-view");
  const detailView = document.getElementById("admin-ist-client-detail-view");
  if (!clientsView || !detailView) return;

  clientsView.classList.remove("hidden");
  detailView.classList.add("hidden");

  const summaryHtml = renderUsdtSummaryBanner(allRecords);

  if (!clientsList.length) {
    if (lastDbErrorMsg) {
      clientsView.innerHTML = `${summaryHtml}<div class="ist-empty-box" style="color:#fca5a5;">${lastDbErrorMsg}</div>`;
      return;
    }
    if (!rtdb && !hasReceivedAnySnapshot) {
      clientsView.innerHTML = `${summaryHtml}<div class="ist-empty-box">N ap konekte ak baz done Firebase la... Tcheke si w konekte ak kont admin lan.</div>`;
      return;
    }
    clientsView.innerHTML = `${summaryHtml}<div class="ist-empty-box">Pa gen okenn kliyan ki koresponn ak filtè sa yo oswa baz done a poko gen tranzaksyon.</div>`;
    return;
  }

  clientsView.innerHTML =
    summaryHtml +
    clientsList
      .map(
        (c) => `
          <button type="button" class="ist-client-card ${c.pendingCount > 0 ? "has-pending" : ""}" data-open-ist-client="${c.uid}">
            <div>
              <div class="ist-client-title">
                <i class="fas fa-user"></i>
                <span>${c.name}</span>
              </div>
              <div class="ist-client-meta">${c.subInfo || c.uid}</div>
              <div class="ist-client-pills">
                <span class="ist-pill">Tranzaksyon: ${c.totalCount}</span>
                <span class="ist-pill pending">An atant: ${c.pendingCount}</span>
                <span class="ist-pill approved">Apwouve: ${c.approvedCount}</span>
                <span class="ist-pill rejected">Rejte: ${c.rejectedCount}</span>
              </div>
            </div>

            <div class="ist-client-right">
              <span class="ist-client-volume">${formatHtg(c.totalVolume)}</span>
              <span class="ist-client-open">Wè tout sa l fè <i class="fas fa-chevron-right"></i></span>
            </div>
          </button>
        `
      )
      .join("");
}

function renderClientDetailView(allRecords) {
  const clientsView = document.getElementById("admin-ist-clients-view");
  const detailView = document.getElementById("admin-ist-client-detail-view");
  const bannerEl = document.getElementById("admin-ist-selected-client-banner");
  const listEl = document.getElementById("admin-istorik-list");
  if (!clientsView || !detailView || !listEl) return;

  clientsView.classList.add("hidden");
  detailView.classList.remove("hidden");

  const clientAllTx = allRecords.filter((tx) => (tx.uid || "unknown") === selectedClientUid);
  const clientFilteredTx = clientAllTx.filter(
    (tx) => matchesTabFilter(tx, activeTab) && matchesCommonFilters(tx)
  );

  if (bannerEl) {
    const clientName = getClientName(selectedClientUid);
    const clientSub = getClientSubInfo(selectedClientUid);
    bannerEl.innerHTML = `
      <div>
        <strong style="font-size:15px;color:#ffffff;">${clientName}</strong>
        <div class="ist-client-meta">${clientSub || selectedClientUid}</div>
      </div>
      <span class="ist-pill approved">${clientFilteredTx.length} / ${clientAllTx.length} operasyon</span>
    `;
  }

  const clientSummaryHtml = activeTab === "usdt" ? renderUsdtSummaryBanner(clientAllTx) : "";

  if (!clientFilteredTx.length) {
    listEl.innerHTML = `${clientSummaryHtml}<div class="ist-empty-box">Pa gen tranzaksyon pou onglet oswa filtè sa a pou kliyan sa a.</div>`;
    return;
  }

  listEl.innerHTML =
    clientSummaryHtml +
    clientFilteredTx
      .map((tx) => {
        const badge = getStatusBadge(tx.status);
        const isPending = badge.key === "pending";
        const isApproved = badge.key === "approved";
        const busy = processingKey === tx.id;
        const clientName = getClientName(tx.uid, tx.receiver, tx.phone);
        const usdtTx = isUsdtRecord(tx);
        const methodLabel = usdtTx
          ? `USDT (${tx.network || "BEP20"}) • ${getUsdtDirectionLabel(tx)}`
          : tx.method || tx.rezo || tx.type || "Tranzaksyon";
        const contactInfo = tx.phone || tx.userPhone || tx.target || tx.txHash || "--";
        const htgVal = getRecordHtgValue(tx);
        const extraInfo =
          tx.netAmount !== undefined
            ? ` • Nèt: <strong>${formatHtg(tx.netAmount)}</strong>`
            : usdtTx
              ? ` • <strong>${getUsdtTokenAmount(tx).toFixed(4)} USDT</strong>`
              : "";

        const needsManualUsdtCredit =
          usdtTx &&
          isApproved &&
          !tx.balanceCredited &&
          getUsdtCreditHtgAmount(tx) > 0;

        const creditBadgeText = tx.balanceCredited
          ? ` • <span style="color:#34d399;">Kredite (${formatHtg(tx.creditedAmount || htgVal)})</span>`
          : "";

        return `
          <div class="ist-tx-card status-${badge.key}" data-tx-id="${tx.id}">
            <div class="ist-tx-head">
              <div>
                <strong>${methodLabel}</strong> • <span>${formatDateTime(tx.createdAt)}</span>
                <div class="ist-tx-sub">ID: <code>${tx.id}</code> • Kliyan: <strong>${clientName}</strong>${creditBadgeText}</div>
              </div>
              <span class="ist-badge" style="background:${badge.color};">${badge.label}</span>
            </div>

            ${renderUsdtSpecificFields(tx)}

            <div class="ist-tx-grid">
              <div><span>Montan:</span> <strong class="is-green">${formatHtg(htgVal)}</strong>${extraInfo}</div>
              <div><span>Kont / Ref:</span> <strong>${contactInfo}</strong></div>
              <div><span>Titulè:</span> <strong>${tx.receiver || "--"}</strong></div>
              <div><span>UID:</span> <code>${tx.uid || "--"}</code></div>
              ${tx.ussdSent ? `<div><span>USSD:</span> <code>${tx.ussdSent}</code></div>` : ""}
              ${tx.rejectReason ? `<div class="ist-reject-line"><span>Rezon rejè:</span> <strong>${tx.rejectReason}</strong></div>` : ""}
            </div>

            <div class="ist-tx-actions">
              <button type="button" class="btn-ist-detail" data-ist-action="detail" data-id="${tx.id}" data-source="${tx._source}">
                <i class="fas fa-eye"></i> Detay
              </button>
              ${
                isPending
                  ? `
                    <button type="button" class="btn-ist-approve" data-ist-action="approve" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
                      ${busy ? "N ap trete..." : "Apwouve"}
                    </button>
                    <button type="button" class="btn-ist-reject" data-ist-action="reject" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
                      Rejte
                    </button>
                  `
                  : ""
              }
              ${
                needsManualUsdtCredit
                  ? `
                    <button type="button" class="btn-ist-approve" data-ist-action="credit-usdt" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
                      ${busy ? "N ap kredite..." : `Kredite ${formatHtg(getUsdtCreditHtgAmount(tx))}`}
                    </button>
                  `
                  : ""
              }
              <button type="button" class="btn-ist-delete" data-ist-action="delete" data-id="${tx.id}" data-source="${tx._source}" ${busy ? "disabled" : ""}>
                Efase
              </button>
            </div>
          </div>
        `;
      })
      .join("");
}

function renderAdminIstorik() {
  try {
    const combined = getCombinedRecords();
    const clientsList = buildClientsSummary(combined);
    updateStats(combined, clientsList.length);

    if (selectedClientUid) {
      const stillExists = combined.some((t) => (t.uid || "unknown") === selectedClientUid);
      if (!stillExists) {
        selectedClientUid = null;
        activeTab = "tout";
      }
    }

    document.querySelectorAll("[data-admin-ist-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.adminIstTab === activeTab);
    });

    if (selectedClientUid) {
      renderClientDetailView(combined);
    } else {
      renderClientsListView(clientsList, combined);
    }
  } catch (err) {
    console.warn("Randi istorik admin:", err);
  }
}

function openResetConfirmModal() {
  document.getElementById("admin-ist-reset-modal")?.classList.remove("hidden");
}

function closeResetConfirmModal() {
  document.getElementById("admin-ist-reset-modal")?.classList.add("hidden");
}

function executeResetFilters() {
  selectedClientUid = null;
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

  closeResetConfirmModal();
  renderAdminIstorik();
}

function openDetailModal(txId, source) {
  const records = getCombinedRecords();
  const tx =
    records.find((r) => String(r.id) === String(txId) && (!source || r._source === source)) ||
    records.find((r) => String(r.id) === String(txId));
  if (!tx) return;

  const badge = getStatusBadge(tx.status);
  const clientName = getClientName(tx.uid, tx.receiver, tx.phone);
  const bodyEl = document.getElementById("admin-ist-detail-body");
  if (!bodyEl) return;

  const usdtTx = isUsdtRecord(tx);
  const clientWallet = getClientReceivingWallet(tx);
  const sysWallet = getSystemWalletAddress(tx);
  const momoTxId = getMobileMoneyTxId(tx);
  const chainHash = getUsdtChainTxHash(tx);
  const sellToSystem = usdtTx && isClientSellingUsdtToSystem(tx);
  const buyFromSystem = usdtTx && isClientBuyingUsdtFromSystem(tx);

  bodyEl.innerHTML = `
    <div class="ist-detail-rows">
      ${
        sellToSystem
          ? `<div class="ist-detail-row"><span>⭐ TXID / Hash (Priyorite)</span><code class="ist-copy-val">${chainHash}</code> ${renderCopyBtn("Hash TXID", chainHash)}</div>`
          : ""
      }
      ${
        buyFromSystem
          ? `
            <div class="ist-detail-row"><span>⭐ ID MonCash / NatCash (Priyorite)</span><code class="ist-copy-val">${momoTxId}</code> ${renderCopyBtn("ID MonCash / NatCash", momoTxId)}</div>
            <div class="ist-detail-row"><span>Adrès Resepsyon Kliyan</span><code class="ist-copy-val">${clientWallet}</code> ${renderCopyBtn("Adrès Resepsyon Kliyan", clientWallet)}</div>
          `
          : ""
      }
      <div class="ist-detail-row"><span>ID Tranzaksyon</span><code>${tx.id}</code> ${renderCopyBtn("ID Tranzaksyon", tx.id)}</div>
      <div class="ist-detail-row"><span>Estati</span><strong style="color:${badge.color};">${badge.label}</strong></div>
      <div class="ist-detail-row"><span>Kliyan</span><strong>${clientName}</strong></div>
      <div class="ist-detail-row"><span>UID</span><code>${tx.uid || "--"}</code> ${renderCopyBtn("UID", tx.uid)}</div>
      <div class="ist-detail-row"><span>Tip / Metòd</span><strong>${usdtTx ? `${getUsdtDirectionLabel(tx)} (${tx.network || "BEP20"})` : (tx.method || tx.rezo || tx.type || "--")}</strong></div>
      <div class="ist-detail-row"><span>Montan HTG</span><strong class="is-green">${formatHtg(getRecordHtgValue(tx))}</strong></div>
      ${
        tx.netAmount !== undefined
          ? `<div class="ist-detail-row"><span>Montan Nèt</span><strong>${formatHtg(tx.netAmount)}</strong></div>`
          : ""
      }
      ${
        usdtTx
          ? `<div class="ist-detail-row"><span>Montan USDT Nèt</span><strong>${getUsdtTokenAmount(tx).toFixed(6)} USDT (${tx.network || "BEP20"})</strong></div>`
          : ""
      }
      ${
        sellToSystem
          ? `<div class="ist-detail-row"><span>Adrès Sistèm nan</span><code class="ist-copy-val">${sysWallet}</code> ${renderCopyBtn("Adrès Sistèm nan", sysWallet)}</div>`
          : ""
      }
      ${
        buyFromSystem && chainHash !== "--"
          ? `<div class="ist-detail-row"><span>TXID / Hash</span><code class="ist-copy-val">${chainHash}</code> ${renderCopyBtn("TXID / Hash", chainHash)}</div>`
          : ""
      }
      <div class="ist-detail-row"><span>Nimewo / Referans</span><strong>${tx.phone || tx.userPhone || tx.target || tx.txHash || "--"}</strong></div>
      <div class="ist-detail-row"><span>Titulè Kont</span><strong>${tx.receiver || "--"}</strong></div>
      ${tx.ussdSent ? `<div class="ist-detail-row"><span>USSD</span><code>${tx.ussdSent}</code></div>` : ""}
      <div class="ist-detail-row"><span>Dat &amp; Lè</span><strong>${formatDateTime(tx.createdAt)}</strong></div>
      ${tx.rejectReason ? `<div class="ist-detail-row"><span>Rezon Rejè</span><strong class="is-red">${tx.rejectReason}</strong></div>` : ""}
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

async function creditUsdtBalanceForRecord(txId, source, forceIfApproved = false) {
  resolveFirebaseInstances();
  if (!rtdb || !txId || processingKey) return;
  processingKey = txId;
  renderAdminIstorik();

  const txPath = `${source || "transactions"}/${txId}`;

  try {
    const snap = await get(ref(rtdb, txPath));
    const txData = snap.exists() ? snap.val() || {} : {};
    const isApproved = normalizeStatus(txData.status) === "approved";
    const alreadyCredited = Boolean(txData.balanceCredited);
    const creditAmt = getUsdtCreditHtgAmount(txData);

    if (!txData.uid || creditAmt <= 0) {
      alert("Tranzaksyon sa a pa gen UID oswa montan HTG pou kredite.");
      return;
    }

    if (alreadyCredited) {
      alert("Balans kliyan an deja kredite pou tranzaksyon sa a.");
      return;
    }

    if (!isApproved && !forceIfApproved) {
      return;
    }

    const balRef = ref(rtdb, `users/${txData.uid}/balance`);
    await runTransaction(balRef, (cur) => roundMoney(toNumber(cur) + creditAmt));

    await update(ref(rtdb, txPath), {
      balanceCredited: true,
      creditedAmount: creditAmt,
      creditedAt: Date.now(),
      creditedBy: auth?.currentUser?.uid || "admin"
    });
  } catch (err) {
    alert("Pa t kapab kredite balans kliyan an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

async function approveRecord(txId, source) {
  resolveFirebaseInstances();
  if (!rtdb || !txId || processingKey) return;
  processingKey = txId;
  renderAdminIstorik();

  const txPath = `${source || "transactions"}/${txId}`;

  try {
    const snap = await get(ref(rtdb, txPath));
    const txData = snap.exists() ? snap.val() || {} : {};
    const alreadyApproved = normalizeStatus(txData.status) === "approved";
    const alreadyCredited = Boolean(txData.balanceCredited);
    const isUsdt = isUsdtRecord(txData);
    const creditAmt = isUsdt ? getUsdtCreditHtgAmount(txData) : 0;

    if (isUsdt && !alreadyApproved && !alreadyCredited && txData.uid && creditAmt > 0) {
      const balRef = ref(rtdb, `users/${txData.uid}/balance`);
      await runTransaction(balRef, (cur) => roundMoney(toNumber(cur) + creditAmt));
    }

    await update(ref(rtdb, txPath), {
      status: "approved",
      statusLabel: "Approuvé",
      approvedAt: Date.now(),
      approvedBy: auth?.currentUser?.uid || "admin",
      ...(isUsdt && !alreadyApproved && !alreadyCredited && txData.uid && creditAmt > 0
        ? {
            balanceCredited: true,
            creditedAmount: creditAmt,
            creditedAt: Date.now()
          }
        : {})
    });
  } catch (err) {
    alert("Pa t kapab apwouve tranzaksyon an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

async function confirmRejectRecord() {
  resolveFirebaseInstances();
  if (!rtdb || !rejectContext || processingKey) return;
  const { id, source } = rejectContext;
  const reason = (document.getElementById("admin-ist-reject-reason")?.value || "").trim() || "Rejte pa administratè a";

  closeRejectModal();
  processingKey = id;
  renderAdminIstorik();

  const path = `${source || "withdrawals"}/${id}`;
  try {
    const snap = await get(ref(rtdb, path));
    const txData = snap.exists() ? snap.val() || {} : {};
    const refundAmt = roundMoney(txData.amount);

    if (
      isWithdrawRecord({ ...txData, _source: source }) &&
      normalizeStatus(txData.status) === "pending" &&
      txData.balanceDeducted &&
      txData.uid &&
      refundAmt > 0 &&
      !txData.balanceRefunded
    ) {
      const balRef = ref(rtdb, `users/${txData.uid}/balance`);
      await runTransaction(balRef, (cur) => roundMoney(toNumber(cur) + refundAmt));
      await update(ref(rtdb, path), {
        status: "rejected",
        statusLabel: "Rejeté",
        rejectReason: reason,
        balanceRefunded: true,
        refundedAmount: refundAmt,
        rejectedAt: Date.now(),
        rejectedBy: auth?.currentUser?.uid || "admin"
      });
    } else {
      await update(ref(rtdb, path), {
        status: "rejected",
        statusLabel: "Rejeté",
        rejectReason: reason,
        rejectedAt: Date.now(),
        rejectedBy: auth?.currentUser?.uid || "admin"
      });
    }
  } catch (err) {
    alert("Pa t kapab rejte tranzaksyon an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

async function deleteRecord(txId, source) {
  resolveFirebaseInstances();
  if (!rtdb || !txId || processingKey) return;
  if (!confirm(`Èske w sèten ou vle efase tranzaksyon ${txId} nèt?`)) return;

  processingKey = txId;
  renderAdminIstorik();

  try {
    await remove(ref(rtdb, `${source || "withdrawals"}/${txId}`));
  } catch (err) {
    alert("Pa t kapab efase tranzaksyon an: " + err.message);
  } finally {
    processingKey = null;
    renderAdminIstorik();
  }
}

function exportFilteredReportCsv() {
  const combined = getCombinedRecords();
  const filtered = combined.filter(
    (tx) =>
      (!selectedClientUid || (tx.uid || "unknown") === selectedClientUid) &&
      matchesTabFilter(tx, activeTab) &&
      matchesCommonFilters(tx)
  );

  if (!filtered.length) {
    alert("Pa gen okenn tranzaksyon nan lis filtre aktyèl la pou ekspòte.");
    return;
  }

  const headers = ["ID", "Sous", "Estati", "Kliyan", "UID", "Metod_Rezo", "Montan_HTG", "Kont_Ref", "Titile", "Dat"];
  const escapeCsv = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;

  const rows = filtered.map((tx) => {
    const badge = getStatusBadge(tx.status);
    return [
      tx.id,
      tx._source || "withdrawals",
      badge.label,
      getClientName(tx.uid, tx.receiver, tx.phone),
      tx.uid || "",
      tx.method || tx.rezo || tx.type || "",
      getRecordHtgValue(tx).toFixed(2),
      tx.phone || tx.userPhone || tx.target || tx.txHash || tx.mobileMoneyTxId || "",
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
  a.href = url;
  a.download = `Istorik-Admin-Echanj-Plus-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function startDbListeners() {
  resolveFirebaseInstances();
  if (!rtdb || dbListenersBound) return;
  dbListenersBound = true;
  lastDbErrorMsg = "";

  const handleDbErr = (pathName, err) => {
    lastDbErrorMsg = `Aksè RTDB (${pathName}) refize oswa gen pwoblèm: ${err?.message || "Permission denied"}`;
    renderAdminIstorik();
  };

  onValue(
    ref(rtdb, "users"),
    (snap) => {
      hasReceivedAnySnapshot = true;
      lastDbErrorMsg = "";
      const next = {};
      if (snap.exists()) {
        snap.forEach((child) => {
          next[child.key] = child.val() || {};
        });
      }
      usersProfileMap = next;
      renderAdminIstorik();
    },
    (err) => handleDbErr("users", err)
  );

  onValue(
    ref(rtdb, "withdrawals"),
    (snap) => {
      hasReceivedAnySnapshot = true;
      lastDbErrorMsg = "";
      const list = [];
      if (snap.exists()) {
        snap.forEach((child) => {
          list.push({ id: child.key, ...(child.val() || {}) });
        });
      }
      allWithdrawals = list;
      renderAdminIstorik();
    },
    (err) => handleDbErr("withdrawals", err)
  );

  onValue(
    ref(rtdb, "transactions"),
    (snap) => {
      hasReceivedAnySnapshot = true;
      lastDbErrorMsg = "";
      const list = [];
      if (snap.exists()) {
        snap.forEach((child) => {
          list.push({ id: child.key, ...(child.val() || {}) });
        });
      }
      allTransactions = list;
      renderAdminIstorik();
    },
    (err) => handleDbErr("transactions", err)
  );
}

function attachAuthWatcher() {
  resolveFirebaseInstances();
  if (!auth || authUnsubscribe) return;

  authUnsubscribe = onAuthStateChanged(auth, (user) => {
    bindAdminIstorikUi();
    if (user) {
      startDbListeners();
      renderAdminIstorik();
    }
  });
}

function pumpInit() {
  attachAuthWatcher();
  startDbListeners();
  renderAdminIstorik();

  if (dbListenersBound) {
    if (initRetryTimer) {
      clearInterval(initRetryTimer);
      initRetryTimer = null;
    }
  }
}

function bindAdminIstorikUi() {
  if (uiBound) return;
  uiBound = true;

  const handleCopyClick = async (e) => {
    const copyBtn = e.target.closest("[data-ist-copy]");
    if (!copyBtn) return;
    e.preventDefault();
    e.stopPropagation();
    await copyTextToClipboard(copyBtn.dataset.istCopy, copyBtn);
  };

  document.getElementById("admin-ist-client-detail-view")?.addEventListener("click", handleCopyClick);
  document.getElementById("admin-ist-detail-modal")?.addEventListener("click", handleCopyClick);

  document.getElementById("admin-ist-clients-view")?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-open-ist-client]");
    if (!card) return;
    selectedClientUid = card.dataset.openIstClient || null;
    activeTab = "tout";
    renderAdminIstorik();
  });

  document.getElementById("btn-back-to-ist-clients")?.addEventListener("click", () => {
    selectedClientUid = null;
    activeTab = "tout";
    renderAdminIstorik();
  });

  document.querySelectorAll("[data-admin-ist-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.adminIstTab || "tout";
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

  document.getElementById("btn-reset-istorik-filters")?.addEventListener("click", openResetConfirmModal);
  document.getElementById("btn-close-ist-reset")?.addEventListener("click", closeResetConfirmModal);
  document.getElementById("btn-confirm-ist-reset-no")?.addEventListener("click", closeResetConfirmModal);
  document.getElementById("btn-confirm-ist-reset-yes")?.addEventListener("click", executeResetFilters);

  document.getElementById("btn-export-istorik-admin")?.addEventListener("click", exportFilteredReportCsv);

  document.getElementById("admin-istorik-list")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-ist-action][data-id]");
    if (!btn) return;
    const action = btn.dataset.istAction;
    const txId = btn.dataset.id;
    const source = btn.dataset.source;

    if (action === "detail") openDetailModal(txId, source);
    if (action === "approve") await approveRecord(txId, source);
    if (action === "credit-usdt") await creditUsdtBalanceForRecord(txId, source, true);
    if (action === "reject") openRejectModal(txId, source);
    if (action === "delete") await deleteRecord(txId, source);
  });

  document.getElementById("btn-close-ist-detail")?.addEventListener("click", closeDetailModal);
  document.getElementById("btn-close-ist-detail-footer")?.addEventListener("click", closeDetailModal);
  document.getElementById("btn-close-ist-reject")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-cancel-ist-reject")?.addEventListener("click", closeRejectModal);
  document.getElementById("btn-confirm-ist-reject")?.addEventListener("click", confirmRejectRecord);

  pumpInit();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bindAdminIstorikUi);
} else {
  bindAdminIstorikUi();
}

initRetryTimer = setInterval(pumpInit, 700);
setTimeout(() => {
  if (initRetryTimer) {
    clearInterval(initRetryTimer);
    initRetryTimer = null;
  }
}, 15000);
