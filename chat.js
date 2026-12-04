import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  push,
  set,
  update,
  onValue
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const TIMEZONE = "America/Port-au-Prince";
const AGENT_START_MINUTES = 9 * 60 + 30; // 9h30 AM
const AGENT_END_MINUTES = 16 * 60 + 30;  // 4h30 PM

let app = null;
let auth = null;
let rtdb = null;

let currentUser = null;
let activeThreadUid = null;
let threadsCache = {};
let usersCache = {};
let messagesUnsub = null;
let threadsUnsub = null;
let usersUnsub = null;
let eventsBound = false;

function resolveFirebaseInstances() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;

  if (!app) {
    if (g.__ECHANJ_FIREBASE_APP__) {
      app = g.__ECHANJ_FIREBASE_APP__;
    } else if (g.firebaseApp) {
      app = g.firebaseApp;
    } else if (g.app && typeof g.app.options === "object") {
      app = g.app;
    } else if (getApps().length) {
      app = getApp();
    } else if (g.__ECHANJ_FIREBASE_CONFIG__ && g.__ECHANJ_FIREBASE_CONFIG__.apiKey) {
      app = initializeApp({
        databaseURL: RTDB_URL,
        ...g.__ECHANJ_FIREBASE_CONFIG__
      });
    } else if (g.firebaseConfig && g.firebaseConfig.apiKey) {
      app = initializeApp({
        databaseURL: RTDB_URL,
        ...g.firebaseConfig
      });
    }
  }

  if (app && !auth) {
    try {
      auth = getAuth(app);
    } catch {
      auth = null;
    }
  }

  if (app && !rtdb) {
    try {
      rtdb = g.__ECHANJ_RTDB__ || getDatabase(app, RTDB_URL);
    } catch {
      try {
        rtdb = getDatabase(app);
      } catch {
        rtdb = null;
      }
    }
  }
}

function isAdminPanelContext() {
  return Boolean(
    document.getElementById("admin-panel") ||
      document.getElementById("admin-login-form") ||
      document.getElementById("admin-verify-pin-form")
  );
}

function getHaitiMinutesAndLabel() {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: TIMEZONE,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).formatToParts(now);

    const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    const totalMin = hh * 60 + mm;
    const isOpen = totalMin >= AGENT_START_MINUTES && totalMin <= AGENT_END_MINUTES;

    return {
      isOpen,
      timeLabel: `${String(hh).padStart(2, "0")}h${String(mm).padStart(2, "0")}`
    };
  } catch {
    return { isOpen: false, timeLabel: "--h--" };
  }
}

function updateAvailabilityUi() {
  const { isOpen, timeLabel } = getHaitiMinutesAndLabel();
  const agentBadge = document.getElementById("ep-agent-badge");
  if (!agentBadge) return;

  if (isOpen) {
    agentBadge.className = "ep-status-pill agent-open";
    agentBadge.innerHTML = `<i class="fas fa-headset"></i> Ajan Imen Ouvri (9h30–4h30 • ${timeLabel})`;
  } else {
    agentBadge.className = "ep-status-pill agent-closed";
    agentBadge.innerHTML = `<i class="fas fa-clock"></i> Ajan Imen Fèmen (Ouvri 9h30–4h30 • ${timeLabel})`;
  }
}

function getClientDisplayName(uid, meta = {}) {
  const u = usersCache[uid] || {};
  return (
    u.fullName ||
    u.fullname ||
    u.name ||
    u.displayName ||
    meta.clientName ||
    u.phone ||
    u.telephone ||
    meta.clientPhone ||
    `Kliyan (${String(uid || "").slice(0, 8) || "N/A"})`
  );
}

function setModeTag(status, uid) {
  const tag = document.getElementById("ep-chat-mode-tag");
  const title = document.getElementById("ep-active-chat-title");
  const sub = document.getElementById("ep-active-chat-sub");
  if (!tag || !title) return;

  const meta = uid ? threadsCache[uid]?.meta || {} : {};
  const clientName = uid ? getClientDisplayName(uid, meta) : "";

  if (uid) {
    title.textContent = clientName;
    if (sub) {
      sub.textContent = meta.clientPhone
        ? `${meta.clientPhone} • UID: ${uid}`
        : `UID: ${uid}`;
    }
  } else {
    title.textContent = "Sant Chat Ajan Échanj Plus";
    if (sub) {
      sub.textContent = "Chwazi yon konvèsasyon kliyan sou bò gòch la pou reponn.";
    }
  }

  if (status === "waiting_agent" || status === "agent_active") {
    tag.textContent = status === "agent_active" ? "Ajan Imen Aktif" : "Ap Tann Ajan Imen";
    tag.classList.add("human");
  } else {
    tag.textContent = "Asistan Otomatik 24/7";
    tag.classList.remove("human");
  }
}

function appendMessage(msg) {
  const box = document.getElementById("ep-chat-messages");
  if (!box) return;

  const div = document.createElement("div");
  const sender = msg.sender === "user" ? "user" : msg.sender === "agent" ? "agent" : "bot";
  div.className = `ep-msg ${sender}`;

  const label =
    sender === "user" ? "Kliyan" : sender === "agent" ? "Ou (Ajan)" : "Asistan 24/7";
  const timeStr = msg.createdAt
    ? new Date(msg.createdAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : "";

  div.innerHTML = `
    <div>${String(msg.text || "").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>
    <div class="ep-msg-meta">${label}${timeStr ? ` • ${timeStr}` : ""}</div>
  `;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function renderMessagesList(msgsObj) {
  const box = document.getElementById("ep-chat-messages");
  if (!box) return;
  box.innerHTML = "";

  const items = Object.entries(msgsObj || {})
    .map(([id, val]) => ({ id, ...(val || {}) }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  if (!items.length) {
    box.innerHTML = `<div style="padding:16px;text-align:center;color:#9ca3af;font-size:13px;">Pokogen mesaj nan konvèsasyon sa a.</div>`;
    return;
  }

  items.forEach(appendMessage);
}

function subscribeThread(uid) {
  if (messagesUnsub) {
    messagesUnsub();
    messagesUnsub = null;
  }

  activeThreadUid = uid || null;
  const meta = uid ? threadsCache[uid]?.meta || {} : {};
  setModeTag(meta.status || "bot", uid);

  if (!rtdb || !uid) {
    renderMessagesList({});
    return;
  }

  update(ref(rtdb, `chats/${uid}/meta`), { unreadByAdmin: 0 }).catch(() => {});

  messagesUnsub = onValue(ref(rtdb, `chats/${uid}/messages`), (snap) => {
    renderMessagesList(snap.exists() ? snap.val() : {});
  });
}

function renderThreadsList() {
  const threadsPanel = document.getElementById("ep-chat-threads");
  const layout = document.getElementById("ep-chat-layout");
  const listEl = document.getElementById("ep-threads-list");
  if (!threadsPanel || !layout || !listEl) return;

  threadsPanel.classList.remove("hidden");
  layout.classList.add("has-threads");

  const entries = Object.entries(threadsCache)
    .map(([uid, data]) => ({ uid, meta: data?.meta || {} }))
    .sort((a, b) => {
      const aWait = a.meta.status === "waiting_agent" ? 1 : 0;
      const bWait = b.meta.status === "waiting_agent" ? 1 : 0;
      if (aWait !== bWait) return bWait - aWait;
      return (b.meta.lastUpdated || 0) - (a.meta.lastUpdated || 0);
    });

  if (!entries.length) {
    listEl.innerHTML = `<div style="padding:12px;font-size:12px;color:#9ca3af;">Pokogen konvèsasyon kliyan.</div>`;
    setModeTag("bot", null);
    return;
  }

  if (!activeThreadUid || !threadsCache[activeThreadUid]) {
    activeThreadUid = entries[0].uid;
    subscribeThread(activeThreadUid);
  } else {
    setModeTag(threadsCache[activeThreadUid]?.meta?.status || "bot", activeThreadUid);
  }

  listEl.innerHTML = entries
    .map(({ uid, meta }) => {
      const unread = Number(meta.unreadByAdmin || 0);
      const clientName = getClientDisplayName(uid, meta);
      const stLabel =
        meta.status === "waiting_agent"
          ? "Ap tann ajan"
          : meta.status === "agent_active"
            ? "Ajan aktif"
            : "Bot 24/7";

      return `
        <button type="button" class="ep-thread-item ${uid === activeThreadUid ? "active" : ""}" data-ep-thread="${uid}">
          <div class="ep-thread-item-top">
            <span>${clientName}</span>
            ${
              unread > 0
                ? `<span class="ep-unread-dot">${unread}</span>`
                : `<span style="font-size:10px;color:#9ca3af;">${stLabel}</span>`
            }
          </div>
          <div class="ep-thread-item-preview">${meta.lastMessage || "..."}</div>
        </button>
      `;
    })
    .join("");
}

async function takeThreadAsAgent(uid) {
  if (!rtdb || !uid) return;
  const now = Date.now();
  const currentMeta = threadsCache[uid]?.meta || {};

  await update(ref(rtdb, `chats/${uid}/meta`), {
    ...currentMeta,
    status: "agent_active",
    agentUid: currentUser?.uid || "admin",
    unreadByAdmin: 0,
    lastUpdated: now
  });

  setModeTag("agent_active", uid);
  renderThreadsList();
}

async function sendAdminReply(text) {
  const clean = String(text || "").trim();
  if (!clean) return;

  resolveFirebaseInstances();
  if (!rtdb || !activeThreadUid) return;

  const now = Date.now();
  const uid = activeThreadUid;
  const currentMeta = threadsCache[uid]?.meta || {};

  await push(ref(rtdb, `chats/${uid}/messages`), {
    sender: "agent",
    text: clean,
    agentUid: currentUser?.uid || "admin",
    createdAt: now
  });

  await set(ref(rtdb, `chats/${uid}/meta`), {
    ...currentMeta,
    clientName: getClientDisplayName(uid, currentMeta),
    status: "agent_active",
    agentUid: currentUser?.uid || "admin",
    lastMessage: clean,
    lastUpdated: now,
    unreadByAdmin: 0,
    unreadByUser: Number(currentMeta.unreadByUser || 0) + 1
  });
}

function bindAdminChatEvents() {
  if (eventsBound) return;
  eventsBound = true;

  document.getElementById("ep-chat-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const inp = document.getElementById("ep-chat-input");
    if (!inp) return;
    const val = inp.value;
    inp.value = "";
    await sendAdminReply(val);
  });

  document.querySelectorAll("[data-ep-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = document.getElementById("ep-chat-input");
      const templates = {
        echanj_minit: "Bonjou, nou tcheke demann echanj minit ou a (frè 16.5%). Tanpri pataje ID tranzaksyon an oswa kòd USSD a si w bezwen verifikasyon.",
        retre: "Bonjou, nou ap verifye demann retrè MonCash / NatCash ou a. Asire w non titulè kont lan ak nimewo a kòrèk.",
        usdt_vann: "Bonjou, pou vann USDT bay sistèm nan, tanpri voye Hash Tranzaksyon (TXID) la ak rezo a (BEP20 / TRC20) pou n verifye.",
        usdt_achte: "Bonjou, pou achte USDT nan men sistèm nan, tanpri konfime ID tranzaksyon peman MonCash / NatCash la ak adrès wallet resepsyon ou.",
        pin_sekirite: "Bonjou, pou sekirite kont ou ak PIN tranzaksyon an, pa pataje PIN ou ak pèsonn epi verifye koneksyon w.",
        ore_sevis: "Sèvis asistans otomatik nou disponib 24/24h, 7/7j. Sèvis ajan imen an ouvri chak jou de 9h30 AM a 4h30 PM."
      };
      if (inp) {
        inp.value = templates[btn.dataset.epTopic] || "";
        inp.focus();
      }
    });
  });

  document.getElementById("btn-ep-request-human")?.addEventListener("click", async () => {
    if (activeThreadUid) {
      await takeThreadAsAgent(activeThreadUid);
    }
  });

  document.getElementById("ep-threads-list")?.addEventListener("click", (e) => {
    const item = e.target.closest("[data-ep-thread]");
    if (!item) return;
    subscribeThread(item.dataset.epThread);
    renderThreadsList();
  });
}

function startAdminChatListeners() {
  resolveFirebaseInstances();
  if (!rtdb) return;

  if (!usersUnsub) {
    usersUnsub = onValue(ref(rtdb, "users"), (snap) => {
      const map = {};
      if (snap.exists()) {
        snap.forEach((child) => {
          map[child.key] = child.val() || {};
        });
      }
      usersCache = map;
      renderThreadsList();
    });
  }

  if (!threadsUnsub) {
    threadsUnsub = onValue(ref(rtdb, "chats"), (snap) => {
      threadsCache = snap.exists() ? snap.val() || {} : {};
      renderThreadsList();
    });
  }
}

function initAdminChat() {
  if (!isAdminPanelContext()) return;

  resolveFirebaseInstances();
  bindAdminChatEvents();
  updateAvailabilityUi();
  setInterval(updateAvailabilityUi, 30000);
  renderThreadsList();

  if (auth) {
    onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      if (currentUser) {
        startAdminChatListeners();
      }
    });
  } else if (rtdb) {
    startAdminChatListeners();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAdminChat);
} else {
  initAdminChat();
}
