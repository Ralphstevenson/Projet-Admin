import {
  ref,
  get,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

export const ADMIN_ALERT_EMAIL = "echanjplus@gmail.com";
export const ADMIN_MAIL_WEBHOOK = "/.netlify/functions/send-tx-email";

export function isRealEmailAddress(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
  return !(
    e.includes("@echanj") ||
    e.endsWith("@phone.local") ||
    e.includes("phone.echanj") ||
    e.startsWith("phone_")
  );
}

export function resolveRealUserEmail(uid, tx = {}, usersMap = {}) {
  const u = usersMap[uid] || {};
  const candidates = [
    tx.realEmail,
    tx.contactEmail,
    tx.gmail,
    tx.userEmail,
    tx.email,
    u.realEmail,
    u.contactEmail,
    u.gmail,
    u.email,
    u.userEmail,
    u.profile?.email,
    u.profile?.gmail,
    u.profile?.contactEmail
  ];
  for (const c of candidates) {
    if (isRealEmailAddress(c)) return String(c).trim();
  }
  return "";
}

async function claimAlertLock(rtdb, lockKey) {
  if (!rtdb) return true;
  const lockRef = ref(rtdb, `adminEmailAlerts/${lockKey}`);
  const res = await runTransaction(lockRef, (curr) => {
    if (curr && (curr.status === "sending" || curr.status === "sent")) return;
    return { status: "sending", claimedAt: Date.now() };
  });
  return Boolean(res.committed);
}

async function finalizeAlertLock(rtdb, lockKey, status, detail = "") {
  if (!rtdb) return;
  const lockRef = ref(rtdb, `adminEmailAlerts/${lockKey}`);
  await runTransaction(lockRef, (curr) => ({
    ...(curr || {}),
    status,
    detail: String(detail || "").slice(0, 200),
    updatedAt: Date.now()
  })).catch(() => {});
}

export async function sendAdminPendingAlert({
  rtdb,
  source,
  tx,
  customerName = "Kliyan",
  usersMap = {}
}) {
  const id = String(tx?.id || "").trim();
  if (!id) return;

  const lockKey = `${source}_${id}_pending`;
  let claimed = false;
  try {
    claimed = await claimAlertLock(rtdb, lockKey);
  } catch (err) {
    console.warn("Lock RTDB pa disponib (tcheke rules adminEmailAlerts):", err?.message || err);
    return;
  }
  if (!claimed) return;

  try {
    const uid = String(tx.uid || "").trim();
    let customerEmail = resolveRealUserEmail(uid, tx, usersMap);
    if (!customerEmail && uid && rtdb) {
      try {
        const snap = await get(ref(rtdb, `users/${uid}`));
        if (snap.exists()) {
          const u = snap.val() || {};
          customerEmail = resolveRealUserEmail(uid, tx, { [uid]: u });
        }
      } catch (_) {}
    }

    const amount = Number(tx.amount || 0);
    const fee = Number(tx.feeAmount ?? 0);
    const net = Number(tx.netAmount ?? amount);
    const isWithdraw = source === "withdrawals";
    const labelType = isWithdraw ? "retrè" : "echanj minit";

    const payload = {
      txId: id,
      status: "pending",
      statusKey: "pending",
      statusLabel: "An atant",
      idempotencyKey: `admin_${lockKey}`,
      toAdmin: true,
      recipientRole: "admin",
      userEmail: ADMIN_ALERT_EMAIL,
      uid,
      fullName: customerName,
      type: tx.type || source,
      rezo: tx.rezo || tx.method || tx.methodKey || labelType,
      amount,
      feeAmount: fee,
      netAmount: net,
      subject: `[ADMIN Échanj Plus] Nouvo ${labelType} pou trete — #${id} (${amount.toFixed(2)} HTG)`,
      bodyText: [
        `Alèt Admin — Nouvo demann ${labelType} pou trete`,
        "",
        `Referans: #${id}`,
        isWithdraw
          ? `Metòd: ${tx.method || tx.methodKey || "--"} | Kont: ${tx.phone ? `+509 ${tx.phone}` : "--"} | Titulè: ${tx.receiver || "--"}`
          : `Rezo: ${String(tx.rezo || "--").toUpperCase()} | Nimewo: ${tx.userPhone || tx.phone || "--"}`,
        `Kliyan: ${customerName} | UID: ${uid || "--"}`,
        `Imèl kliyan: ${customerEmail || "Pa gen imèl reyèl"}`,
        isWithdraw
          ? `Montan: ${amount.toFixed(2)} HTG`
          : `Montan: ${amount.toFixed(2)} HTG | Frè: ${fee.toFixed(2)} HTG | Nèt: ${net.toFixed(2)} HTG`,
        "",
        "Ouvri https://paneln.netlify.app/ pou w verifye epi apwouve oswa rejte."
      ].join("\n")
    };

    const res = await fetch(ADMIN_MAIL_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      await finalizeAlertLock(rtdb, lockKey, "failed", `http_${res.status}`);
      return;
    }
    await finalizeAlertLock(rtdb, lockKey, "sent", ADMIN_ALERT_EMAIL);
  } catch (err) {
    await finalizeAlertLock(rtdb, lockKey, "failed", err?.message || "error");
  }
}

export async function sendCustomerStatusEmail({
  rtdb,
  source,
  tx,
  newStatus,
  customerName = "Kliyan",
  rejectReason = "",
  usersMap = {}
}) {
  const id = String(tx?.id || "").trim();
  const uid = String(tx?.uid || "").trim();
  if (!id) return;

  let customerEmail = resolveRealUserEmail(uid, tx, usersMap);
  if (!customerEmail && uid && rtdb) {
    try {
      const snap = await get(ref(rtdb, `users/${uid}`));
      if (snap.exists()) {
        const u = snap.val() || {};
        usersMap[uid] = u;
        customerEmail = resolveRealUserEmail(uid, tx, usersMap);
      }
    } catch (_) {}
  }

  if (!customerEmail) return;

  const isWithdraw = source === "withdrawals";
  const isApproved = newStatus === "approved";
  const statusLabel = isApproved ? "Valide" : "Rejte";
  const amount = Number(tx.amount || 0).toFixed(2);
  const fee = Number(tx.feeAmount ?? 0).toFixed(2);
  const net = Number(tx.netAmount ?? amount).toFixed(2);

  const payload = {
    txId: id,
    status: newStatus,
    statusKey: newStatus,
    statusLabel,
    idempotencyKey: `${source}_${id}_${newStatus}`,
    toAdmin: false,
    recipientRole: "customer",
    userEmail: customerEmail,
    uid,
    fullName: customerName,
    type: tx.type || source,
    rezo: tx.rezo || tx.method || tx.methodKey || "",
    amount: Number(amount),
    feeAmount: Number(fee),
    netAmount: Number(net),
    subject: isWithdraw
      ? `Échanj Plus — Retrè ${statusLabel.toLowerCase()} (#${id})`
      : `Échanj Plus — Tranzaksyon ${statusLabel.toLowerCase()} (#${id})`,
    bodyText: [
      `Bonjou ${customerName},`,
      "",
      isApproved
        ? `Demann ${isWithdraw ? "retrè" : "echanj minit"} ou an (#${id}) apwouve avèk siksè.`
        : `Demann ${isWithdraw ? "retrè" : "echanj minit"} ou an (#${id}) rejte. Rezon: ${rejectReason || "Rejte pa administratè a"}.`,
      isWithdraw
        ? `Metòd: ${tx.method || tx.methodKey || "--"} | Montan: ${amount} HTG | Kont: ${tx.phone ? `+509 ${tx.phone}` : "--"}`
        : `Rezo: ${String(tx.rezo || "--").toUpperCase()} | Montan: ${amount} HTG | Frè: ${fee} HTG | Nèt: ${net} HTG`,
      "",
      "Ekip Échanj Plus"
    ].join("\n")
  };

  try {
    await fetch(ADMIN_MAIL_WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    console.warn("Pa t ka voye imèl kliyan:", err);
  }
}
