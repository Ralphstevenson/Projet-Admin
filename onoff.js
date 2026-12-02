import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getDatabase,
  ref,
  onValue,
  update
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyAjK6EPlokkARHnakMaDRjqRzN-yQqlayU",
  authDomain: "echanj-plus.firebaseapp.com",
  databaseURL: "https://echanj-plus-default-rtdb.firebaseio.com",
  projectId: "echanj-plus",
  storageBucket: "echanj-plus.firebasestorage.app",
  messagingSenderId: "117332306453",
  appId: "1:117332306453:web:41d04226aa15ca5c3fbc1c",
  measurementId: "G-LPGLMCR7HP"
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const rtdb = getDatabase(app);
const SITE_CONTROL_PATH = "settings/siteControl";

const form = document.getElementById("site-control-form");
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

function setStatus(msg) {
  if (!statusEl) return;
  statusEl.textContent = msg;
}

function applySiteControlData(data = {}) {
  if (inputs.rateBuy) inputs.rateBuy.value = data.rateBuy ?? "";
  if (inputs.rateSell) inputs.rateSell.value = data.rateSell ?? "";
  if (inputs.systemFee) inputs.systemFee.value = data.systemFee ?? 16.5;
  if (inputs.referralBonus) inputs.referralBonus.value = data.referralBonusPercent ?? 3;

  if (inputs.exchangeActive) inputs.exchangeActive.checked = Boolean(data.exchangeActive);
  if (inputs.withdrawActive) inputs.withdrawActive.checked = Boolean(data.withdrawActive);
  if (inputs.maintenanceMode) inputs.maintenanceMode.checked = Boolean(data.maintenanceMode);

  const channels = data.channels || {};
  if (inputs.channelDigicel) inputs.channelDigicel.checked = channels.digicel !== false;
  if (inputs.channelNatcom) inputs.channelNatcom.checked = channels.natcom !== false;
  if (inputs.channelUsdt) inputs.channelUsdt.checked = channels.usdt_bep20 !== false;
  if (inputs.channelTrx) inputs.channelTrx.checked = channels.trx_trc20 !== false;

  if (inputs.announcement) inputs.announcement.value = data.announcement ?? "";
}

function collectPayload() {
  return {
    rateBuy: Number(inputs.rateBuy?.value || 0),
    rateSell: Number(inputs.rateSell?.value || 0),
    systemFee: Number(inputs.systemFee?.value || 0),
    referralBonusPercent: Number(inputs.referralBonus?.value ?? 3),
    exchangeActive: Boolean(inputs.exchangeActive?.checked),
    withdrawActive: Boolean(inputs.withdrawActive?.checked),
    maintenanceMode: Boolean(inputs.maintenanceMode?.checked),
    channels: {
      digicel: Boolean(inputs.channelDigicel?.checked),
      natcom: Boolean(inputs.channelNatcom?.checked),
      usdt_bep20: Boolean(inputs.channelUsdt?.checked),
      trx_trc20: Boolean(inputs.channelTrx?.checked)
    },
    announcement: String(inputs.announcement?.value || "").trim(),
    updatedAt: Date.now()
  };
}

window.addEventListener("echanj:adminState", (ev) => {
  canWriteSiteControl = Boolean(ev.detail?.isAdmin && ev.detail?.pinVerified);
});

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

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!canWriteSiteControl) {
    setStatus("Konekte epi verifye PIN admin an anvan w anrejistre.");
    return;
  }

  try {
    setStatus("Ap anrejistre paramèt sit la nan Firebase...");
    await update(ref(rtdb, SITE_CONTROL_PATH), collectPayload());
    setStatus("Paramèt sit la anrejistre avèk siksè.");
  } catch (err) {
    const code = err?.code || "rtdb/error";
    setStatus(`Erè lè w ap anrejistre (${code}).`);
  }
});
