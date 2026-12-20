/* site-control.js - Kontwòl Operasyon & Paramèt Sit (Admin - sec-akey) */

import { getApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  set,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const SITE_CONTROL_PATH = "settings/siteControl";

function resolveAdminFirebase() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  const app =
    g.__ECHANJ_ADMIN_APP__ ||
    g.__ECHANJ_FIREBASE_APP__ ||
    (getApps().length ? getApp() : null);

  const auth = g.__ECHANJ_ADMIN_AUTH__ || g.__ECHANJ_AUTH__ || (app ? getAuth(app) : null);

  let rtdb = g.__ECHANJ_ADMIN_RTDB__ || g.__ECHANJ_RTDB__ || null;
  if (!rtdb && app) {
    const dbUrl = String(g.__ECHANJ_RTDB_URL__ || app?.options?.databaseURL || DEFAULT_RTDB_URL)
      .trim()
      .replace(/\/+$/, "");
    rtdb = /^https?:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(dbUrl)
      ? getDatabase(app, dbUrl)
      : getDatabase(app);
  }

  if (app) {
    g.__ECHANJ_FIREBASE_APP__ = app;
    g.__ECHANJ_ADMIN_APP__ = app;
  }
  if (auth) {
    g.__ECHANJ_AUTH__ = auth;
    g.__ECHANJ_ADMIN_AUTH__ = auth;
  }
  if (rtdb) {
    g.__ECHANJ_RTDB__ = rtdb;
    g.__ECHANJ_ADMIN_RTDB__ = rtdb;
  }

  return { app, auth, rtdb };
}

const DEFAULTS = {
  rateBuy: 135,
  rateSell: 140,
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
  },
  announcement: ""
};

let unsubSiteControl = null;
let authUnsub = null;
let isFormBound = false;

function setStatus(message, type = "info") {
  const el = document.getElementById("site-control-status");
  if (!el) return;
  el.textContent = message;
  if (type === "error") {
    el.style.color = "#f87171";
  } else if (type === "success") {
    el.style.color = "#34d399";
  } else {
    el.style.color = "#fbbf24";
  }
}

function normalizeControl(raw = {}) {
  const ch = raw.channels || {};
  const systemFee = Number(raw.systemFee ?? DEFAULTS.systemFee);

  return {
    rateBuy: Number(raw.rateBuy ?? DEFAULTS.rateBuy),
    rateSell: Number(raw.rateSell ?? DEFAULTS.rateSell),
    systemFee,
    feeNatcom: Number(raw.feeNatcom ?? systemFee ?? DEFAULTS.feeNatcom),
    feeDigicel: Number(raw.feeDigicel ?? systemFee ?? DEFAULTS.feeDigicel),
    referralBonusPercent: Number(raw.referralBonusPercent ?? DEFAULTS.referralBonusPercent),
    exchangeActive: raw.exchangeActive !== false,
    withdrawActive: raw.withdrawActive !== false,
    maintenanceMode: Boolean(raw.maintenanceMode),
    channels: {
      digicel: ch.digicel !== false,
      natcom: ch.natcom !== false,
      usdt_bep20: ch.usdt_bep20 !== false,
      trx_trc20: ch.trx_trc20 !== false
    },
    announcement: String(raw.announcement ?? "")
  };
}

function fillFormFromControl(raw = {}) {
  const cfg = normalizeControl(raw);
  window.__SITE_CONTROL__ = cfg;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = String(val);
  };
  const setChk = (id, val) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.checked = Boolean(val);
  };

  setVal("ctrl-rate-buy", cfg.rateBuy);
  setVal("ctrl-rate-sell", cfg.rateSell);
  setVal("ctrl-system-fee", cfg.systemFee);
  setVal("ctrl-fee-natcom", cfg.feeNatcom);
  setVal("ctrl-fee-digicel", cfg.feeDigicel);
  setVal("ctrl-referral-bonus", cfg.referralBonusPercent);
  setVal("ctrl-site-announcement", cfg.announcement);

  setChk("ctrl-exchange-active", cfg.exchangeActive);
  setChk("ctrl-withdraw-active", cfg.withdrawActive);
  setChk("ctrl-maintenance-mode", cfg.maintenanceMode);
  setChk("ctrl-channel-digicel", cfg.channels.digicel);
  setChk("ctrl-channel-natcom", cfg.channels.natcom);
  setChk("ctrl-channel-usdt", cfg.channels.usdt_bep20);
  setChk("ctrl-channel-trx", cfg.channels.trx_trc20);
}

function readFormPayload(adminUid = "admin") {
  const num = (id, fallback) => {
    const raw = parseFloat(document.getElementById(id)?.value ?? "");
    return Number.isFinite(raw) ? raw : fallback;
  };
  const chk = (id, fallback = true) => {
    const el = document.getElementById(id);
    return el ? Boolean(el.checked) : fallback;
  };

  const systemFee = num("ctrl-system-fee", DEFAULTS.systemFee);

  return {
    rateBuy: num("ctrl-rate-buy", DEFAULTS.rateBuy),
    rateSell: num("ctrl-rate-sell", DEFAULTS.rateSell),
    systemFee,
    feeNatcom: num("ctrl-fee-natcom", systemFee),
    feeDigicel: num("ctrl-fee-digicel", systemFee),
    referralBonusPercent: num("ctrl-referral-bonus", DEFAULTS.referralBonusPercent),
    exchangeActive: chk("ctrl-exchange-active", true),
    withdrawActive: chk("ctrl-withdraw-active", true),
    maintenanceMode: chk("ctrl-maintenance-mode", false),
    channels: {
      digicel: chk("ctrl-channel-digicel", true),
      natcom: chk("ctrl-channel-natcom", true),
      usdt_bep20: chk("ctrl-channel-usdt", true),
      trx_trc20: chk("ctrl-channel-trx", true)
    },
    announcement: String(document.getElementById("ctrl-site-announcement")?.value || "")
      .trim()
      .slice(0, 200),
    updatedAt: serverTimestamp(),
    updatedBy: adminUid
  };
}

function startSiteControlListener() {
  const { rtdb } = resolveAdminFirebase();
  if (!rtdb) return;

  stopSiteControlListener();
  unsubSiteControl = onValue(
    ref(rtdb, SITE_CONTROL_PATH),
    (snap) => {
      fillFormFromControl(snap.exists() ? snap.val() : DEFAULTS);
    },
    (err) => {
      setStatus(`Erè lekti paramèt: ${err?.message || err}`, "error");
    }
  );
}

function stopSiteControlListener() {
  if (unsubSiteControl) {
    try {
      unsubSiteControl();
    } catch (_) {}
    unsubSiteControl = null;
  }
}

function bindSiteControlForm() {
  if (isFormBound) return;
  const form = document.getElementById("site-control-form");
  if (!form) return;
  isFormBound = true;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const { auth, rtdb } = resolveAdminFirebase();
    if (!auth?.currentUser || !rtdb) {
      setStatus("Ou dwe konekte kòm admin anvan w anrejistre.", "error");
      return;
    }

    const btn = document.getElementById("btn-save-site-control");
    const payload = readFormPayload(auth.currentUser.uid);

    if (payload.rateBuy <= 0 || payload.rateSell <= 0) {
      setStatus("To Achte ak To Vant dwe pi gran pase 0.", "error");
      return;
    }

    try {
      if (btn) btn.disabled = true;
      setStatus("N ap anrejistre paramèt yo...", "info");

      await set(ref(rtdb, SITE_CONTROL_PATH), payload);
      window.__SITE_CONTROL__ = normalizeControl(payload);
      window.dispatchEvent(
        new CustomEvent("echanj:siteControlUpdated", { detail: window.__SITE_CONTROL__ })
      );

      setStatus("Paramèt sit la anrejistre avèk siksè!", "success");
    } catch (err) {
      setStatus(`Pa t kapab anrejistre: ${err?.message || err}`, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

function bootAuthWatcher() {
  const { auth } = resolveAdminFirebase();
  if (!auth || authUnsub) return;

  authUnsub = onAuthStateChanged(auth, (user) => {
    bindSiteControlForm();
    if (user) {
      startSiteControlListener();
    } else {
      stopSiteControlListener();
    }
  });
}

function init() {
  bindSiteControlForm();
  fillFormFromControl(DEFAULTS);
  bootAuthWatcher();

  // Si admin-auth.js chaje yon ti kras pi ta
  if (!authUnsub) {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      bootAuthWatcher();
      if (authUnsub || tries >= 20) clearInterval(timer);
    }, 250);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
