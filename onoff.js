import {
  getDatabase,
  ref,
  onValue,
  update,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const SITE_CONTROL_PATH = "settings/siteControl";
const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

function resolveRtdb() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  if (g.__ECHANJ_ADMIN_RTDB__) return g.__ECHANJ_ADMIN_RTDB__;
  if (g.__ECHANJ_RTDB__) return g.__ECHANJ_RTDB__;
  const app = g.__ECHANJ_ADMIN_APP__ || g.__ECHANJ_FIREBASE_APP__;
  if (!app) return null;
  const dbUrl = String(g.__ECHANJ_RTDB_URL__ || app?.options?.databaseURL || DEFAULT_RTDB_URL)
    .trim()
    .replace(/\/+$/, "");
  const db = /^https?:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(dbUrl)
    ? getDatabase(app, dbUrl)
    : getDatabase(app);
  g.__ECHANJ_RTDB__ = db;
  g.__ECHANJ_ADMIN_RTDB__ = db;
  return db;
}

function resolveAuth() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  return g.__ECHANJ_ADMIN_AUTH__ || g.__ECHANJ_AUTH__ || null;
}

const form = document.getElementById("site-control-form");
const saveBtn = document.getElementById("btn-save-site-control");
const statusEl = document.getElementById("site-control-status");

const inputs = {
  rateBuy: document.getElementById("ctrl-rate-buy"),
  rateSell: document.getElementById("ctrl-rate-sell"),
  systemFee: document.getElementById("ctrl-system-fee"),
  feeNatcom: document.getElementById("ctrl-fee-natcom"),
  feeDigicel: document.getElementById("ctrl-fee-digicel"),
  referralBonus: document.getElementById("ctrl-referral-bonus"),
  exchangeActive: document.getElementById("ctrl-exchange-active"),
  withdrawActive: document.getElementById("ctrl-withdraw-active"),
  maintenanceMode: document.getElementById("ctrl-maintenance-mode"),
  channelDigicel: document.getElementById("ctrl-channel-digicel"),
  channelNatcom: document.getElementById("ctrl-channel-natcom"),
  channelUsdt: document.getElementById("ctrl-channel-usdt"),
  channelTrx: document.getElementById("ctrl-channel-trx"),
  announcement: document.getElementById("ctrl-site-announcement")
};

let canWriteSiteControl = false;
let statusTimer = null;
let listenerAttached = false;

function hasAdminWriteAccess() {
  if (typeof window.__ECHANJ_ADMIN__?.isReady === "function") {
    return Boolean(window.__ECHANJ_ADMIN__.isReady());
  }
  const auth = resolveAuth();
  return Boolean(canWriteSiteControl || auth?.currentUser);
}

function setStatus(msg, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.style.color = isError ? "#dc2626" : "#047857";
  if (statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }
  if (msg && !isError) {
    statusTimer = setTimeout(() => {
      if (statusEl.textContent === msg) statusEl.textContent = "";
    }, 4500);
  }
}

function setSaveBusy(busy) {
  if (!saveBtn) return;
  if (!saveBtn.dataset.defaultHtml) saveBtn.dataset.defaultHtml = saveBtn.innerHTML;
  saveBtn.disabled = Boolean(busy);
  saveBtn.innerHTML = busy
    ? '<i class="fas fa-spinner fa-spin"></i> Ap anrejistre...'
    : saveBtn.dataset.defaultHtml;
}

function parseNonNegativeNumber(rawVal, fallback = 0) {
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

function applySiteControlData(data = {}) {
  const sysFee = data.systemFee ?? 16.5;
  const normalized = {
    rateBuy: data.rateBuy ?? "",
    rateSell: data.rateSell ?? "",
    systemFee: sysFee,
    feeNatcom: data.feeNatcom ?? sysFee,
    feeDigicel: data.feeDigicel ?? sysFee,
    referralBonusPercent: data.referralBonusPercent ?? 3,
    exchangeActive: data.exchangeActive !== false,
    withdrawActive: data.withdrawActive !== false,
    maintenanceMode: Boolean(data.maintenanceMode),
    channels: {
      digicel: data.channels?.digicel !== false,
      natcom: data.channels?.natcom !== false,
      usdt_bep20: data.channels?.usdt_bep20 !== false,
      trx_trc20: data.channels?.trx_trc20 !== false
    },
    announcement: String(data.announcement ?? "")
  };

  window.__ADMIN_SITE_CONTROL__ = normalized;
  window.__SITE_CONTROL__ = normalized;

  const setVal = (el, v) => {
    if (el && document.activeElement !== el) el.value = v;
  };
  const setChk = (el, v) => {
    if (el && document.activeElement !== el) el.checked = Boolean(v);
  };

  setVal(inputs.rateBuy, normalized.rateBuy);
  setVal(inputs.rateSell, normalized.rateSell);
  setVal(inputs.systemFee, normalized.systemFee);
  setVal(inputs.feeNatcom, normalized.feeNatcom);
  setVal(inputs.feeDigicel, normalized.feeDigicel);
  setVal(inputs.referralBonus, normalized.referralBonusPercent);
  setVal(inputs.announcement, normalized.announcement);

  setChk(inputs.exchangeActive, normalized.exchangeActive);
  setChk(inputs.withdrawActive, normalized.withdrawActive);
  setChk(inputs.maintenanceMode, normalized.maintenanceMode);
  setChk(inputs.channelDigicel, normalized.channels.digicel);
  setChk(inputs.channelNatcom, normalized.channels.natcom);
  setChk(inputs.channelUsdt, normalized.channels.usdt_bep20);
  setChk(inputs.channelTrx, normalized.channels.trx_trc20);
}

function collectPayload() {
  const sysFee = parseNonNegativeNumber(inputs.systemFee?.value, 16.5);
  const auth = resolveAuth();
  return {
    rateBuy: parseNonNegativeNumber(inputs.rateBuy?.value, 0),
    rateSell: parseNonNegativeNumber(inputs.rateSell?.value, 0),
    systemFee: sysFee,
    feeNatcom: parseNonNegativeNumber(inputs.feeNatcom?.value, sysFee),
    feeDigicel: parseNonNegativeNumber(inputs.feeDigicel?.value, sysFee),
    referralBonusPercent: parseNonNegativeNumber(inputs.referralBonus?.value, 3),
    exchangeActive: Boolean(inputs.exchangeActive?.checked),
    withdrawActive: Boolean(inputs.withdrawActive?.checked),
    maintenanceMode: Boolean(inputs.maintenanceMode?.checked),
    channels: {
      digicel: Boolean(inputs.channelDigicel?.checked),
      natcom: Boolean(inputs.channelNatcom?.checked),
      usdt_bep20: Boolean(inputs.channelUsdt?.checked),
      trx_trc20: Boolean(inputs.channelTrx?.checked)
    },
    announcement: String(inputs.announcement?.value || "").trim().slice(0, 200),
    updatedAt: serverTimestamp(),
    updatedBy: window.__ECHANJ_ADMIN__?.uid || auth?.currentUser?.uid || "admin"
  };
}

function attachSiteControlListener() {
  if (listenerAttached) return;
  const rtdb = resolveRtdb();
  if (!rtdb) return;
  listenerAttached = true;

  onValue(
    ref(rtdb, SITE_CONTROL_PATH),
    (snap) => {
      if (snap.exists()) {
        applySiteControlData(snap.val() || {});
      } else {
        applySiteControlData({
          systemFee: 16.5,
          feeNatcom: 16.5,
          feeDigicel: 18.5,
          referralBonusPercent: 3,
          exchangeActive: true,
          withdrawActive: true,
          maintenanceMode: false,
          channels: { digicel: true, natcom: true, usdt_bep20: true, trx_trc20: true }
        });
      }
    },
    (err) => {
      setStatus(`Erè lekti paramèt (${err?.code || "rtdb/error"}).`, true);
    }
  );
}

window.addEventListener("echanj:adminState", (ev) => {
  canWriteSiteControl = Boolean(ev.detail?.isAdmin && ev.detail?.pinVerified);
  attachSiteControlListener();
});

attachSiteControlListener();
window.addEventListener("DOMContentLoaded", attachSiteControlListener);
setTimeout(attachSiteControlListener, 400);

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!hasAdminWriteAccess()) {
    setStatus("Konekte epi verifye PIN admin an anvan w anrejistre.", true);
    return;
  }

  const rtdb = resolveRtdb();
  if (!rtdb) {
    setStatus("Baz done Firebase la poko pare soti nan admin-auth.js.", true);
    return;
  }

  const payload = collectPayload();
  setSaveBusy(true);

  try {
    setStatus("Ap anrejistre paramèt sit la nan Firebase...");
    await update(ref(rtdb, SITE_CONTROL_PATH), payload);
    window.__ADMIN_SITE_CONTROL__ = payload;
    window.__SITE_CONTROL__ = payload;
    window.dispatchEvent(new CustomEvent("echanj:siteControlUpdated", { detail: payload }));
    setStatus("Paramèt sit la anrejistre avèk siksè.", false);
  } catch (err) {
    setStatus(`Erè lè w ap anrejistre (${err?.code || "rtdb/error"}).`, true);
  } finally {
    setSaveBusy(false);
  }
});
