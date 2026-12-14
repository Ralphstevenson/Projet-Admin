import {
  getDatabase,
  ref,
  onValue,
  update
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

function resolveRtdb() {
  if (window.__ECHANJ_RTDB__) return window.__ECHANJ_RTDB__;
  if (window.__ECHANJ_FIREBASE_APP__) return getDatabase(window.__ECHANJ_FIREBASE_APP__);
  return getDatabase();
}

const rtdb = resolveRtdb();
const OPERATOR_FEES_PATH = "settings/siteControl/operatorFees";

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

function showFeeStatus(message, isError = false) {
  const statusEl = document.getElementById("site-control-status");
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#ef4444" : "#22c55e";
}

async function saveOperatorFeesToFirebase(nextFees) {
  await update(ref(rtdb, OPERATOR_FEES_PATH), {
    natcom: Number(nextFees.natcom),
    digicel: Number(nextFees.digicel),
    updatedAt: Date.now()
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const natcomInput = document.getElementById("ctrl-fee-natcom");
  const digicelInput = document.getElementById("ctrl-fee-digicel");
  const formEl = document.getElementById("site-control-form");

  syncOperatorFeeInputs(window.__OPERATOR_FEES__);

  onValue(ref(rtdb, OPERATOR_FEES_PATH), (snapshot) => {
    if (snapshot.exists()) {
      syncOperatorFeeInputs(snapshot.val() || {});
    } else {
      syncOperatorFeeInputs({ natcom: 16.5, digicel: 18.5 });
    }
  });

  if (formEl) {
    formEl.addEventListener("submit", async () => {
      if (window.__ECHANJ_ADMIN__ && !window.__ECHANJ_ADMIN__.isReady()) {
        showFeeStatus("Debloke sesyon PIN admin lan anvan.", true);
        return;
      }

      const current = window.__OPERATOR_FEES__ || { natcom: 16.5, digicel: 18.5 };
      const natcomVal = parseFeeInput(natcomInput?.value, current.natcom);
      const digicelVal = parseFeeInput(digicelInput?.value, current.digicel);

      const updated = { natcom: natcomVal, digicel: digicelVal };
      window.__OPERATOR_FEES__ = updated;

      try {
        await saveOperatorFeesToFirebase(updated);
        showFeeStatus(`Frè anrejistre: Natcom ${natcomVal}% • Digicel ${digicelVal}%.`);
      } catch (err) {
        console.error("Erè anrejistreman frè operatè:", err);
        showFeeStatus("Erè anrejistreman frè operatè: " + err.message, true);
      }
    });
  }
});
