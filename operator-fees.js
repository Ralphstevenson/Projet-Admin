import {
  getApp,
  getApps,
  initializeApp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getDatabase,
  ref,
  onValue
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const DEFAULT_RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const OPERATOR_FEES_PATH = "settings/siteControl/operatorFees";

function resolveRtdb() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  if (g.__ECHANJ_ADMIN_RTDB__) return g.__ECHANJ_ADMIN_RTDB__;
  if (g.__ECHANJ_RTDB__) return g.__ECHANJ_RTDB__;

  const app =
    g.__ECHANJ_ADMIN_APP__ ||
    g.__ECHANJ_FIREBASE_APP__ ||
    (getApps().length ? getApp() : null);

  if (!app) {
    if (g.__ECHANJ_FIREBASE_CONFIG__?.apiKey) {
      const created = initializeApp(g.__ECHANJ_FIREBASE_CONFIG__);
      g.__ECHANJ_FIREBASE_APP__ = created;
      g.__ECHANJ_ADMIN_APP__ = created;
      return getDatabase(created, DEFAULT_RTDB_URL);
    }
    return null;
  }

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

window.__OPERATOR_FEES__ = {
  natcom: 16.5,
  digicel: 18.5
};

function normalizeChannelKey(channel) {
  const clean = String(channel || "").trim().toLowerCase();
  if (clean.includes("natcom")) return "natcom";
  if (clean.includes("digicel")) return "digicel";
  return clean;
}

window.getOperatorFeePercent = function (channel, fallbackFee = null) {
  const key = normalizeChannelKey(channel);
  const fees = window.__OPERATOR_FEES__ || {};

  if (key === "natcom" && fees.natcom !== undefined && fees.natcom !== null && !Number.isNaN(Number(fees.natcom))) {
    return Number(fees.natcom);
  }
  if (key === "digicel" && fees.digicel !== undefined && fees.digicel !== null && !Number.isNaN(Number(fees.digicel))) {
    return Number(fees.digicel);
  }

  if (fallbackFee !== null && fallbackFee !== undefined && !Number.isNaN(Number(fallbackFee))) {
    return Number(fallbackFee);
  }

  return Number(window.__SITE_CONTROL__?.systemFee ?? 16.5);
};

function parseFeeInput(value, fallbackVal) {
  if (value === "" || value === null || value === undefined) return fallbackVal;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 100) return fallbackVal;
  return Number(num);
}

function syncOperatorFeeInputs(rawFees = {}) {
  const prev = window.__OPERATOR_FEES__ || { natcom: 16.5, digicel: 18.5 };
  const nextFees = {
    natcom: parseFeeInput(rawFees.natcom, prev.natcom),
    digicel: parseFeeInput(rawFees.digicel, prev.digicel)
  };

  window.__OPERATOR_FEES__ = nextFees;

  const natcomInput = document.getElementById("ctrl-fee-natcom");
  const digicelInput = document.getElementById("ctrl-fee-digicel");

  if (natcomInput && document.activeElement !== natcomInput) {
    natcomInput.value = String(nextFees.natcom);
  }
  if (digicelInput && document.activeElement !== digicelInput) {
    digicelInput.value = String(nextFees.digicel);
  }

  window.dispatchEvent(new CustomEvent("echanj:operatorFeesUpdated", { detail: nextFees }));
}

let listenerAttached = false;

function attachOperatorFeesListener() {
  if (listenerAttached) return;
  const rtdb = resolveRtdb();
  if (!rtdb) return;
  listenerAttached = true;

  onValue(
    ref(rtdb, OPERATOR_FEES_PATH),
    (snapshot) => {
      if (snapshot.exists()) {
        syncOperatorFeeInputs(snapshot.val() || {});
      } else {
        syncOperatorFeeInputs({ natcom: 16.5, digicel: 18.5 });
      }
    },
    (err) => {
      console.warn("Erè lekti frè operatè:", err?.message || err);
    }
  );
}

function initOperatorFees() {
  syncOperatorFeeInputs(window.__OPERATOR_FEES__);
  attachOperatorFeesListener();
  if (!listenerAttached) {
    setTimeout(attachOperatorFeesListener, 350);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initOperatorFees);
} else {
  initOperatorFees();
}

window.addEventListener("echanj:siteControlUpdated", (ev) => {
  const detail = ev?.detail;
  if (!detail) return;
  syncOperatorFeeInputs({
    natcom: detail.feeNatcom ?? detail.operatorFees?.natcom,
    digicel: detail.feeDigicel ?? detail.operatorFees?.digicel
  });
});
