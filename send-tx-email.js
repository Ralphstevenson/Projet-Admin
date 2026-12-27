const nodemailer = require("nodemailer");

const ALLOWED_ORIGINS = new Set([
  "https://echanjpluss.netlify.app",
  "https://echanjplus-ars.netlify.app",
  // Ajoute URL Netlify / domèn pèsonalize sit Admin lan isit la si l diferan:
  // "https://admin-echanjplus.netlify.app"
]);

function isAllowedOrigin(origin) {
  const clean = String(origin || "").trim();
  if (!clean) return false;
  if (ALLOWED_ORIGINS.has(clean)) return true;
  if (process.env.EXTRA_ALLOWED_ORIGINS) {
    const extra = process.env.EXTRA_ALLOWED_ORIGINS
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (extra.includes(clean)) return true;
  }
  return false;
}

function isSystemFakeEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return true;
  return (
    e.includes("@echanj") ||
    e.endsWith("@phone.local") ||
    e.includes("phone.echanj") ||
    e.startsWith("phone_")
  );
}

exports.handler = async (event) => {
  const origin = event.headers?.origin || event.headers?.Origin || "";
  const corsHeaders = {
    "Access-Control-Allow-Origin": isAllowedOrigin(origin)
      ? origin
      : "https://echanjpluss.netlify.app",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: corsHeaders,
      body: JSON.stringify({ ok: false, error: "method_not_allowed" })
    };
  }

  const gmailUser = String(process.env.GMAIL_USER || "").trim();
  const gmailPass = String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");

  if (!gmailUser || !gmailPass) {
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ ok: false, error: "missing_gmail_env" })
    };
  }

  let data = {};
  try {
    data = JSON.parse(event.body || "{}");
  } catch (_) {
    return {
      statusCode: 400,
      headers: corsHeaders,
      body: JSON.stringify({ ok: false, error: "invalid_json" })
    };
  }

  const isAdminAlert = Boolean(data.toAdmin) || String(data.recipientRole || "").toLowerCase() === "admin";
  const adminEmail = String(
    process.env.ADMIN_ALERT_EMAIL || process.env.SUPPORT_EMAIL || gmailUser
  ).trim();

  const rawToEmail = String(data.userEmail || data.email || "").trim();
  const toEmail = isAdminAlert ? adminEmail : rawToEmail;

  if (!toEmail) {
    return {
      statusCode: 400,
      headers: corsHeaders,
      body: JSON.stringify({ ok: false, error: "missing_user_email" })
    };
  }

  if (!isAdminAlert && isSystemFakeEmail(toEmail)) {
    return {
      statusCode: 400,
      headers: corsHeaders,
      body: JSON.stringify({
        ok: false,
        error: "invalid_recipient_email",
        detail: "System phone-generated email is not deliverable"
      })
    };
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: gmailUser, pass: gmailPass }
  });

  const txRef = data.txId ? ` #${data.txId}` : "";
  const defaultSubject = isAdminAlert
    ? `[ADMIN Échanj Plus] Nouvo tranzaksyon pou trete${txRef}`
    : `Échanj Plus — Mizajou${txRef}`;

  try {
    const info = await transporter.sendMail({
      from: `"Échanj Plus" <${gmailUser}>`,
      to: toEmail,
      replyTo: String(process.env.SUPPORT_EMAIL || gmailUser).trim(),
      subject: data.subject || defaultSubject,
      text: data.bodyText || ""
    });

    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({
        ok: true,
        messageId: info.messageId,
        recipientRole: isAdminAlert ? "admin" : "customer"
      })
    };
  } catch (err) {
    console.error("SMTP sendMail error:", err?.code || "", err?.message || err);
    return {
      statusCode: 502,
      headers: corsHeaders,
      body: JSON.stringify({
        ok: false,
        error: "smtp_error",
        code: err?.code || null,
        detail: err?.message || "smtp_error"
      })
    };
  }
};
