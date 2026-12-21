import {
  getDatabase,
  ref,
  onValue,
  update,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const SITE_CONTROL_PATH = "settings/siteControl";
const OPERATOR_FEES_PATH = "settings/siteControl/operatorFees";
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

function getDomRefs() {
  return {
    form: document.getElementById("site-control-form"),
    saveBtn: document.getElementById("btn-save-site-control"),
    statusEl: document.getElementById("site-control-status"),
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
}

let canWriteSiteControl = false;
let statusTimer = null;
let listenerAttached = false;
let formBound = false;

function hasAdminWriteAccess() {
  if (typeof window.__ECHANJ_ADMIN__?.isReady === "function") {
    return Boolean(window.__ECHANJ_ADMIN__.isReady());
  }
  const auth = resolveAuth();
  return Boolean(canWriteSiteControl || auth?.currentUser);
}

function setStatus(msg, isError = false) {
  const { statusEl } = getDomRefs();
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
  const { saveBtn } = getDomRefs();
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
  const dom = getDomRefs();
  const sysFee = data.systemFee ?? 16.5;
  const normalized = {
    rateBuy: data.rateBuy ?? "",
    rateSell: data.rateSell ?? "",
    systemFee: sysFee,
    feeNatcom: data.feeNatcom ?? data.operatorFees?.natcom ?? sysFee,
    feeDigicel: data.feeDigicel ?? data.operatorFees?.digicel ?? sysFee,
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

  const setVal = (el, val) => {
    if (el && document.activeElement !== el) el.value = val;
  };
  const setChk = (el, val) => {
    if (el && document.activeElement !== el) el.checked = Boolean(val);
  };

  setVal(dom.rateBuy, normalized.rateBuy);
  setVal(dom.rateSell, normalized.rateSell);
  setVal(dom.systemFee, normalized.systemFee);
  setVal(dom.feeNatcom, normalized.feeNatcom);
  setVal(dom.feeDigicel, normalized.feeDigicel);
  setVal(dom.referralBonus, normalized.referralBonusPercent);
  setVal(dom.announcement, normalized.announcement);

  setChk(dom.exchangeActive, normalized.exchangeActive);
  setChk(dom.withdrawActive, normalized.withdrawActive);
  setChk(dom.maintenanceMode, normalized.maintenanceMode);
  setChk(dom.channelDigicel, normalized.channels.digicel);
  setChk(dom.channelNatcom, normalized.channels.natcom);
  setChk(dom.channelUsdt, normalized.channels.usdt_bep20);
  setChk(dom.channelTrx, normalized.channels.trx_trc20);
}

function collectPayload() {
  const dom = getDomRefs();
  const sysFee = parseNonNegativeNumber(dom.systemFee?.value, 16.5);
  const auth = resolveAuth();

  return {
    rateBuy: parseNonNegativeNumber(dom.rateBuy?.value, 0),
    rateSell: parseNonNegativeNumber(dom.rateSell?.value, 0),
    systemFee: sysFee,
    feeNatcom: parseNonNegativeNumber(dom.feeNatcom?.value, sysFee),
    feeDigicel: parseNonNegativeNumber(dom.feeDigicel?.value, sysFee),
    referralBonusPercent: parseNonNegativeNumber(dom.referralBonus?.value, 3),
    exchangeActive: Boolean(dom.exchangeActive?.checked),
    withdrawActive: Boolean(dom.withdrawActive?.checked),
    maintenanceMode: Boolean(dom.maintenanceMode?.checked),
    channels: {
      digicel: Boolean(dom.channelDigicel?.checked),
      natcom: Boolean(dom.channelNatcom?.checked),
      usdt_bep20: Boolean(dom.channelUsdt?.checked),
      trx_trc20: Boolean(dom.channelTrx?.checked)
    },
    announcement: String(dom.announcement?.value || "").trim().slice(0, 200),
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
          channels: {
            digicel: true,
            natcom: true,
            usdt_bep20: true,
            trx_trc20: true
          }
        });
      }
    },
    (err) => {
      setStatus(`Erè lekti paramèt (${err?.code || "rtdb/error"}).`, true);
    }
  );
}

function bindFormSubmit() {
  if (formBound) return;
  const { form } = getDomRefs();
  if (!form) return;
  formBound = true;

  form.addEventListener("submit", async (e) => {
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
      await update(ref(rtdb, OPERATOR_FEES_PATH), {
        natcom: payload.feeNatcom,
        digicel: payload.feeDigicel,
        updatedAt: Date.now()
      });
      window.__ADMIN_SITE_CONTROL__ = payload;
      window.__SITE_CONTROL__ = payload;
      window.__OPERATOR_FEES__ = {
        natcom: payload.feeNatcom,
        digicel: payload.feeDigicel
      };
      window.dispatchEvent(new CustomEvent("echanj:siteControlUpdated", { detail: payload }));
      setStatus("Paramèt sit la anrejistre avèk siksè.", false);
    } catch (err) {
      const code = err?.code || "rtdb/error";
      setStatus(`Erè lè w ap anrejistre (${code}).`, true);
    } finally {
      setSaveBusy(false);
    }
  });
}

function bootOnOff() {
  bindFormSubmit();
  attachSiteControlListener();
}

window.addEventListener("echanj:adminState", (ev) => {
  canWriteSiteControl = Boolean(ev.detail?.isAdmin && ev.detail?.pinVerified);
  bootOnOff();
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootOnOff);
} else {
  bootOnOff();
}

let bootRetries = 0;
const bootTimer = setInterval(() => {
  bootRetries += 1;
  bootOnOff();
  if ((formBound && listenerAttached) || bootRetries >= 25) {
    clearInterval(bootTimer);
  }
}, 250);
