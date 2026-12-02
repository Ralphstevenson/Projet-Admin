import {
  getDatabase,
  ref,
  onValue,
  update
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const SITE_CONTROL_PATH = "settings/siteControl";

function resolveRtdb() {
  if (window.__ECHANJ_RTDB__) {
    return window.__ECHANJ_RTDB__;
  }
  if (window.__ECHANJ_FIREBASE_APP__) {
    return getDatabase(window.__ECHANJ_FIREBASE_APP__);
  }
  return null;
}

const form = document.getElementById("site-control-form");
const saveBtn = document.getElementById("btn-save-site-control");
const statusEl = document.getElementById("site-control-status");

const inputs = {
  rateBuy: document.getElementById("ctrl-rate-buy"),
  rateSell: document.getElementById("ctrl-rate-sell"),
  systemFee: document.getElementById("ctrl-system-fee"),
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
  return Boolean(canWriteSiteControl);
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
      if (statusEl.textContent === msg) {
        statusEl.textContent = "";
      }
    }, 4500);
  }
}

function setSaveBusy(busy) {
  if (!saveBtn) return;
  if (!saveBtn.dataset.defaultHtml) {
    saveBtn.dataset.defaultHtml = saveBtn.innerHTML;
  }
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
  const normalized = {
    rateBuy: data.rateBuy ?? "",
    rateSell: data.rateSell ?? "",
    systemFee: data.systemFee ?? 16.5,
    referralBonusPercent: data.referralBonusPercent ?? 3,
    exchangeActive: Boolean(data.exchangeActive),
    withdrawActive: Boolean(data.withdrawActive),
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

  if (inputs.rateBuy) inputs.rateBuy.value = normalized.rateBuy;
  if (inputs.rateSell) inputs.rateSell.value = normalized.rateSell;
  if (inputs.systemFee) inputs.systemFee.value = normalized.systemFee;
  if (inputs.referralBonus) inputs.referralBonus.value = normalized.referralBonusPercent;

  if (inputs.exchangeActive) inputs.exchangeActive.checked = normalized.exchangeActive;
  if (inputs.withdrawActive) inputs.withdrawActive.checked = normalized.withdrawActive;
  if (inputs.maintenanceMode) inputs.maintenanceMode.checked = normalized.maintenanceMode;

  if (inputs.channelDigicel) inputs.channelDigicel.checked = normalized.channels.digicel;
  if (inputs.channelNatcom) inputs.channelNatcom.checked = normalized.channels.natcom;
  if (inputs.channelUsdt) inputs.channelUsdt.checked = normalized.channels.usdt_bep20;
  if (inputs.channelTrx) inputs.channelTrx.checked = normalized.channels.trx_trc20;

  if (inputs.announcement) inputs.announcement.value = normalized.announcement;
}

function collectPayload() {
  return {
    rateBuy: parseNonNegativeNumber(inputs.rateBuy?.value, 0),
    rateSell: parseNonNegativeNumber(inputs.rateSell?.value, 0),
    systemFee: parseNonNegativeNumber(inputs.systemFee?.value, 16.5),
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
    updatedAt: Date.now(),
    updatedBy: window.__ECHANJ_ADMIN__?.uid || "04XOCXY8gVO1EXImWutFPQCaenG3"
  };
}

function attachSiteControlListener() {
  if (listenerAttached) return;
  const rtdb = resolveRtdb();
  if (!rtdb) return;
  listenerAttached = true;

  onValue(ref(rtdb, SITE_CONTROL_PATH), (snap) => {
    if (snap.exists()) {
      applySiteControlData(snap.val() || {});
    } else {
      applySiteControlData({
        systemFee: 16.5,
        referralBonusPercent: 3,
        exchangeActive: true,
        withdrawActive: true,
        maintenanceMode: false,
        channels: {
          digicel: true,
          natcom: true,
          usdt_bep20: true,
          trx_trc20: true
        }
      });
    }
  });
}

window.addEventListener("echanj:adminState", (ev) => {
  canWriteSiteControl = Boolean(ev.detail?.isAdmin && ev.detail?.pinVerified);
  attachSiteControlListener();
});

attachSiteControlListener();
window.addEventListener("DOMContentLoaded", attachSiteControlListener);

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!hasAdminWriteAccess()) {
    setStatus("Konekte epi verifye PIN admin an anvan w anrejistre.", true);
    return;
  }

  const rtdb = resolveRtdb();
  if (!rtdb) {
    setStatus("Baz done Firebase la poko pare soti nan script.js.", true);
    return;
  }

  const payload = collectPayload();
  setSaveBusy(true);

  try {
    setStatus("Ap anrejistre paramèt sit la nan Firebase...");
    await update(ref(rtdb, SITE_CONTROL_PATH), payload);
    window.__ADMIN_SITE_CONTROL__ = payload;
    setStatus("Paramèt sit la anrejistre avèk siksè.", false);
  } catch (err) {
    const code = err?.code || "rtdb/error";
    setStatus(`Erè lè w ap anrejistre (${code}).`, true);
  } finally {
    setSaveBusy(false);
  }
});
