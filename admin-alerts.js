import {
  ref,
  get,
  onChildAdded,
  onChildChanged,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const ADMIN_EMAIL = "echanjplus@gmail.com";
const ADMIN_MAIL_WEBHOOK = "https://echanjpluss.netlify.app/.netlify/functions/send-tx-email";
const RTDB_BASE_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

function isRealEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
  if (
    e.includes("@echanj") ||
    e.endsWith("@phone.local") ||
    e.includes("phone.echanj") ||
    e.startsWith("phone_")
  ) {
    return false;
  }
  return true;
}

function pickRealEmail(obj = {}) {
  const list = [
    obj.realEmail,
    obj.contactEmail,
    obj.gmail,
    obj.email,
    obj.userEmail,
    obj.profile?.email,
    obj.profile?.gmail,
    obj.profile?.contactEmail
  ];
  for (const item of list) {
    if (isRealEmail(item)) return String(item).trim();
  }
  return "";
}

async function getCustomerProfile(rtdb, uid) {
  if (!uid) return {};
  if (rtdb) {
    try {
      const snap = await get(ref(rtdb, `users/${uid}`));
      if (snap.exists()) return snap.val() || {};
    } catch (_) {}
  }
  try {
    const res = await fetch(`${RTDB_BASE_URL}/users/${encodeURIComponent(uid)}.json`);
    if (res.ok) return (await res.json()) || {};
  } catch (_) {}
  return {};
}

async function claimAdminAlertLock(rtdb, lockKey) {
  if (!rtdb) return true;
  const lockRef = ref(rtdb, `adminEmailAlerts/${lockKey}`);
  const res = await runTransaction(lockRef, (current) => {
    if (current && (current.status === "sending" || current.status === "sent")) {
      return; // abort: deja pran
    }
    return { status: "sending", claimedAt: Date.now() };
  });
  return Boolean(res.committed);
}

async function finalizeAdminAlertLock(rtdb, lockKey, status, detail = "") {
  if (!rtdb) return;
  const lockRef = ref(rtdb, `adminEmailAlerts/${lockKey}`);
  await runTransaction(lockRef, (current) => ({
    ...(current || {}),
    status,
    detail: String(detail || "").slice(0, 200),
    updatedAt: Date.now()
  })).catch(() => {});
}

export async function sendAdminPendingAlert(rtdb, source, txId, txData = {}) {
  const status = String(txData.status || "pending").trim().toLowerCase();
  if (!txId || status !== "pending") return { ok: false, skipped: true };

  const lockKey = `${source}_${txId}_pending`;
  const claimed = await claimAdminAlertLock(rtdb, lockKey);
  if (!claimed) return { ok: true, skipped: true, reason: "already_claimed" };

  try {
    const uid = String(txData.uid || txData.userId || "").trim();
    const userProfile = await getCustomerProfile(rtdb, uid);
    const customerEmail = pickRealEmail(txData) || pickRealEmail(userProfile) || "Pa gen imèl reyèl";
    const customerName = txData.fullName || txData.userName || userProfile.fullName || userProfile.name || "Kliyan";
    const phone = txData.userPhone || txData.phone || txData.senderPhone || userProfile.phone || "---";
    const type = txData.type || source;
    const rezo = txData.rezo || txData.methodLabel || txData.method || "---";
    const amount = Number(txData.amount || 0).toFixed(2);
    const fee = Number(txData.feeAmount ?? txData.fee ?? 0).toFixed(2);
    const net = Number(txData.netAmount ?? amount).toFixed(2);

    const payload = {
      txId: String(txId),
      status: "pending",
      statusKey: "pending",
      statusLabel: "An atant (Admin)",
      idempotencyKey: `admin_${lockKey}`,
      toAdmin: true,
      userEmail: ADMIN_EMAIL,
      uid,
      fullName: customerName,
      type,
      rezo,
      amount: Number(amount),
      feeAmount: Number(fee),
      netAmount: Number(net),
      subject: `[ADMIN Échanj Plus] Nouvo ${type} pou trete — #${txId} (${amount} HTG)`,
      bodyText: [
        "Alèt Admin — Nouvo tranzaksyon pou trete",
        "",
        `Referans: #${txId}`,
        `Sous: ${source} | Tip: ${type} | Rezo/Metòd: ${rezo}`,
        `Kliyan: ${customerName} | UID: ${uid || "---"}`,
        `Telefòn: ${phone}`,
        `Imèl kliyan (rezoud): ${customerEmail}`,
        `Montan: ${amount} HTG | Frè: ${fee} HTG | Nèt: ${net} HTG`,
        `Dat: ${txData.createdAt || new Date().toISOString()}`,
        "",
        "Ouvri Panel Admin lan pou w verifye epi valide oswa rejte."
      ].join("\n")
    };

    const res = await fetch(ADMIN_MAIL_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      await finalizeAdminAlertLock(rtdb, lockKey, "failed", `http_${res.status}`);
      return { ok: false, reason: `http_${res.status}`, details: errText };
    }

    await finalizeAdminAlertLock(rtdb, lockKey, "sent", ADMIN_EMAIL);
    return { ok: true, sentTo: ADMIN_EMAIL };
  } catch (err) {
    await finalizeAdminAlertLock(rtdb, lockKey, "failed", err?.message || "error");
    return { ok: false, reason: "network_error" };
  }
}

export function startAdminTransactionAlerts(rtdb, { sinceMs = Date.now() - 5 * 60 * 1000 } = {}) {
  if (!rtdb) return;
  const paths = ["transactions", "withdrawals"];

  for (const path of paths) {
    const colRef = ref(rtdb, path);

    const handleSnap = (snap) => {
      const txId = snap.key;
      const val = snap.val() || {};
      if (String(val.status || "").toLowerCase() !== "pending") return;

      const createdMs = Date.parse(val.createdAt || "");
      if (Number.isFinite(createdMs) && createdMs < sinceMs) return;

      sendAdminPendingAlert(rtdb, path, txId, val).catch((e) => {
        console.warn("Admin alert error:", path, txId, e);
      });
    };

    onChildAdded(colRef, handleSnap);
    onChildChanged(colRef, handleSnap);
  }
}
