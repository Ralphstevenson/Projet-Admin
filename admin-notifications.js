import { ref, get, update } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import {
  notifyTransactionByGmail,
  resolveRealEmailFromObject
} from "./notifications.js";

const RTDB_BASE_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

async function resolveAdminCustomerEmail(rtdb, txData = {}) {
  const direct = resolveRealEmailFromObject(txData);
  if (direct) return direct;

  const uid = String(txData.uid || txData.userId || "").trim();
  if (!uid) return "";

  if (rtdb) {
    try {
      const snap = await get(ref(rtdb, `users/${uid}`));
      if (snap.exists()) {
        const resolved = resolveRealEmailFromObject(snap.val() || {});
        if (resolved) return resolved;
      }
    } catch (_) {}
  }

  try {
    const res = await fetch(`${RTDB_BASE_URL}/users/${encodeURIComponent(uid)}.json`);
    if (!res.ok) return "";
    const data = await res.json();
    return resolveRealEmailFromObject(data || {});
  } catch (_) {
    return "";
  }
}

export async function notifyAdminTransactionStatus({
  rtdb,
  txId,
  txData = {},
  newStatus = "approved",
  txPath = "",
  userTxPath = ""
}) {
  if (!txId) return { ok: false, reason: "missing_tx_id" };

  const normalizedStatus = String(newStatus || "approved").trim().toLowerCase();
  const realEmail = await resolveAdminCustomerEmail(rtdb, txData);

  const enrichedTx = {
    ...txData,
    txId: String(txId),
    status: normalizedStatus,
    userEmail: realEmail || ""
  };

  if (rtdb && realEmail && txData.userEmail !== realEmail) {
    const patch = { userEmail: realEmail, email: realEmail };
    if (txPath) {
      try { await update(ref(rtdb, txPath), patch); } catch (_) {}
    }
    if (userTxPath) {
      try { await update(ref(rtdb, userTxPath), patch); } catch (_) {}
    }
  }

  const notifyFn = window.notifyTransactionByGmail || notifyTransactionByGmail;
  return notifyFn(txId, enrichedTx, normalizedStatus);
}

export function approveTransactionWithGmail(opts) {
  return notifyAdminTransactionStatus({ ...opts, newStatus: "approved" });
}

export function rejectTransactionWithGmail(opts) {
  return notifyAdminTransactionStatus({ ...opts, newStatus: "rejected" });
}

export function refundTransactionWithGmail(opts) {
  return notifyAdminTransactionStatus({ ...opts, newStatus: "refunded" });
}

window.notifyAdminTransactionStatus = notifyAdminTransactionStatus;
window.approveTransactionWithGmail = approveTransactionWithGmail;
window.rejectTransactionWithGmail = rejectTransactionWithGmail;
window.refundTransactionWithGmail = refundTransactionWithGmail;
