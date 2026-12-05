import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  push,
  update
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const TIMEZONE = "America/Port-au-Prince";
const AGENT_START_MINUTES = 9 * 60 + 30; // 9h30 AM
const AGENT_END_MINUTES = 16 * 60 + 30;  // 4h30 PM

const BRAND_LOGO_URL =
  "https://i.postimg.cc/D8bzphdx/530920446-122106871802966385-5212985514265651524-n-removebg-preview.png";

const ADMIN_QUICK_REPLIES = [
  {
    label: "Minit (16.5%)",
    text: "Bonjou! Sou Échanj Plus, echanj minit (Digicel / Natcom) fèt ak frè 16.5%. Tanpri pataje ID tranzaksyon w oswa detay operasyon an pou n verifye l pou ou."
  },
  {
    label: "Retrè MonCash/NatCash",
    text: "Bonjou! Pou retrè MonCash / NatCash (50 HTG – 5,000 HTG), asire w non titulè kont lan ak nimewo a kòrèk. N ap verifye demann ou an kounye a."
  },
  {
    label: "USDT / TRX TXID",
    text: "Bonjou! Pou verifikasyon USDT / TRX, tanpri konfime rezo a (BEP20 oswa TRC20) epi voye Hash Tranzaksyon (TXID) oswa ID peman an."
  },
  {
    label: "Mèsi & Konfime",
    text: "Tranzaksyon w lan an tretman / verifye. Mèsi dèske w fè Échanj Plus konfyans! Èske gen lòt bagay nou ka ede w avè l?"
  }
];

let app = null;
let auth = null;
let rtdb = null;

let currentAdminUser = null;
let allThreads = [];
let activeFilter = "all";
let searchTerm = "";
let selectedUid = null;
let selectedMeta = {};
let threadMessagesUnsub = null;
let allChatsUnsub = null;
let eventsBound = false;
let sendingAdminReply = false;

function resolveAdminFirebase() {
  const g = typeof globalThis !== "undefined" ? globalThis : window;

  try {
    if (!rtdb) {
      rtdb = g.__ECHANJ_RTDB__ || g.rtdb || g.database || null;
    }

    if (!app) {
      if (g.__ECHANJ_FIREBASE_APP__) {
        app = g.__ECHANJ_FIREBASE_APP__;
      } else if (g.firebaseApp) {
        app = g.firebaseApp;
      } else if (getApps().length) {
        app = getApp();
      } else if (g.__ECHANJ_FIREBASE_CONFIG__?.apiKey) {
        app = initializeApp({
          databaseURL: RTDB_URL,
          ...g.__ECHANJ_FIREBASE_CONFIG__
        });
      } else if (g.firebaseConfig?.apiKey) {
        app = initializeApp({
          databaseURL: RTDB_URL,
          ...g.firebaseConfig
        });
      }
    }

    if (!auth) {
      auth = g.__ECHANJ_AUTH__ || g.auth || null;
    }
    if (app && !auth) {
      try {
        auth = getAuth(app);
      } catch {
        auth = null;
      }
    }

    if (!rtdb && app) {
      try {
        const hasDbUrlInOptions = Boolean(app.options && app.options.databaseURL);
        rtdb = hasDbUrlInOptions ? getDatabase(app) : getDatabase(app, RTDB_URL);
      } catch {
        try {
          rtdb = getDatabase(app);
        } catch (dbErr) {
          console.warn("[Échanj Plus Admin Chat] getDatabase fallback warning:", dbErr);
        }
      }
    }

    if (!rtdb && !app) {
      const tempApp = initializeApp(
        { apiKey: "AIzaSyDummyKeyForRTDBOnly", databaseURL: RTDB_URL },
        "ep-admin-rtdb-only"
      );
      rtdb = getDatabase(tempApp, RTDB_URL);
    }

    if (rtdb && !g.__ECHANJ_RTDB__) {
      g.__ECHANJ_RTDB__ = rtdb;
    }
  } catch (err) {
    console.warn("[Échanj Plus Admin Chat] Firebase resolve warning:", err);
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTime(ts) {
  const n = Number(ts || 0);
  if (!n) return "";
  try {
    return new Date(n).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function getHaitiShiftInfo() {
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

function updateAdminShiftBadge() {
  const badge = document.getElementById("ep-admin-shift-badge");
  if (!badge) return;
  const { isOpen, timeLabel } = getHaitiShiftInfo();
  badge.textContent = isOpen
    ? `Sèvis Ajan Ouvri (9h30–4h30 • ${timeLabel})`
    : `Orè Ajan: 9h30–4h30 (Kounye a ${timeLabel})`;
  badge.classList.toggle("is-open", isOpen);
}

function showAdminNotice(msgText) {
  const box = document.getElementById("ep-admin-messages");
  if (!box) return;
  const note = document.createElement("div");
  note.className = "ep-admin-empty";
  note.textContent = msgText;
  box.appendChild(note);
  box.scrollTop = box.scrollHeight;
}

function getStatusLabel(status) {
  if (status === "waiting_agent") return "Ap tann ajan";
  if (status === "agent_active") return "Ajan aktif";
  return "Bot 24/7";
}

function ensureAdminChatDom() {
  const host =
    document.getElementById("ep-admin-chat-mount") ||
    document.getElementById("paj-admin-chat") ||
    document.getElementById("admin-chat-section");

  if (!host || document.getElementById("ep-admin-chat-shell")) return;

  const quickButtonsHtml = ADMIN_QUICK_REPLIES.map(
    (item, idx) => `
      <button
        type="button"
        class="ep-admin-quick-btn"
        data-ep-quick-idx="${idx}"
        title="${escapeHtml(item.text)}"
      >
        ${escapeHtml(item.label)}
      </button>
    `
  ).join("");

  host.innerHTML = `
    <div id="ep-admin-chat-shell" class="ep-admin-chat-shell">
      <aside class="ep-admin-sidebar">
        <div class="ep-admin-sidebar-top">
          <div class="ep-admin-brand-row">
            <img src="${BRAND_LOGO_URL}" alt="Échanj Plus" class="ep-admin-brand-img">
            <div>
              <strong>Sipò Kliyan — Admin</strong>
              <small id="ep-admin-total-count">0 konvèsasyon</small>
            </div>
          </div>

          <div id="ep-admin-shift-badge" class="ep-admin-shift-badge">Orè Ajan: 9h30–4h30</div>

          <input
            type="search"
            id="ep-admin-search-input"
            class="ep-admin-search-input"
            placeholder="Chèche kliyan, UID oswa mesaj..."
            autocomplete="off"
          >

          <div class="ep-admin-filter-row" role="group" aria-label="Filtre konvèsasyon">
            <button type="button" class="ep-admin-filter-btn is-active" data-ep-admin-filter="all">Tout</button>
            <button type="button" class="ep-admin-filter-btn" data-ep-admin-filter="waiting_agent">Ap tann ajan</button>
            <button type="button" class="ep-admin-filter-btn" data-ep-admin-filter="agent_active">Aktif</button>
            <button type="button" class="ep-admin-filter-btn" data-ep-admin-filter="bot">Bot</button>
          </div>
        </div>

        <div id="ep-admin-threads" class="ep-admin-threads" aria-live="polite"></div>
      </aside>

      <section class="ep-admin-main">
        <div class="ep-admin-main-head">
          <div>
            <strong id="ep-admin-active-client">Chwazi yon konvèsasyon kliyan</strong>
            <div id="ep-admin-active-sub" class="ep-admin-active-sub">
              Chak kliyan gen konvèsasyon pèsonèl li nan baz done a.
            </div>
          </div>
          <div class="ep-admin-actions">
            <button type="button" id="btn-ep-admin-take-chat" class="ep-admin-action-btn primary" disabled>
              <i class="fas fa-headset"></i> Pran Chat la
            </button>
            <button type="button" id="btn-ep-admin-return-bot" class="ep-admin-action-btn" disabled>
              <i class="fas fa-robot"></i> Mete Sou Bot
            </button>
          </div>
        </div>

        <div id="ep-admin-quick-replies" class="ep-admin-quick-replies" aria-label="Repons rapid ajan">
          ${quickButtonsHtml}
        </div>

        <div id="ep-admin-messages" class="ep-admin-messages" aria-live="polite">
          <div class="ep-admin-empty">Seleksyone yon kliyan sou bò goch la pou w wè istwa mesaj li epi reponn li.</div>
        </div>

        <form id="ep-admin-reply-form" class="ep-admin-reply-form" action="javascript:void(0);">
          <input
            type="text"
            id="ep-admin-reply-input"
            class="ep-admin-reply-input"
            placeholder="Ekri repons ajan / admin Échanj Plus la..."
            autocomplete="off"
            disabled
          >
          <button type="submit" id="btn-ep-admin-send" class="ep-admin-send-btn" disabled>
            <i class="fas fa-paper-plane"></i>
            <span>Voye</span>
          </button>
        </form>
      </section>
    </div>
  `;
}

function renderThreadList() {
  const listEl = document.getElementById("ep-admin-threads");
  const countEl = document.getElementById("ep-admin-total-count");
  if (!listEl) return;

  const q = searchTerm.toLowerCase().trim();
  const filtered = allThreads.filter((t) => {
    const st = t.status || "bot";
    if (activeFilter !== "all" && st !== activeFilter) return false;
    if (!q) return true;
    const hay = `${t.clientName || ""} ${t.uid || ""} ${t.lastMessage || ""}`.toLowerCase();
    return hay.includes(q);
  });

  if (countEl) {
    countEl.textContent = `${filtered.length} / ${allThreads.length} konvèsasyon`;
  }

  listEl.innerHTML = "";
  if (!filtered.length) {
    listEl.innerHTML = `<div class="ep-admin-empty">Pa gen konvèsasyon ki koresponn ak filtè sa a.</div>`;
    return;
  }

  filtered.forEach((t) => {
    const st = t.status || "bot";
    const unread = Number(t.unreadByAdmin || 0);
    const isSelected = t.uid === selectedUid;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ep-admin-thread-item ${isSelected ? "is-selected" : ""} status-${st}`;
    btn.innerHTML = `
      <div class="ep-admin-thread-top">
        <span class="ep-admin-thread-name">${escapeHtml(t.clientName || t.uid)}</span>
        <span class="ep-admin-thread-time">${escapeHtml(formatTime(t.lastUpdated))}</span>
      </div>
      <div class="ep-admin-thread-preview">${escapeHtml(t.lastMessage || "Pa gen mesaj ankò")}</div>
      <div class="ep-admin-thread-foot">
        <span class="ep-admin-badge ${st}">${escapeHtml(getStatusLabel(st))}</span>
        ${unread > 0 ? `<span class="ep-admin-unread">${unread}</span>` : ""}
      </div>
    `;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      selectClientThread(t.uid, t);
    });
    listEl.appendChild(btn);
  });
}

function buildAdminMessageAvatar(sender) {
  if (sender === "agent") {
    return `
      <span class="ep-msg-avatar ep-avatar-agent" aria-hidden="true">
        <img src="${BRAND_LOGO_URL}" alt="Échanj Plus">
      </span>
    `;
  }
  if (sender === "bot") {
    return `
      <span class="ep-msg-avatar ep-avatar-bot" aria-hidden="true">
        <i class="fas fa-robot"></i>
      </span>
    `;
  }
  return `
    <span class="ep-msg-avatar ep-avatar-user" aria-hidden="true">
      <i class="fas fa-user"></i>
    </span>
  `;
}

function renderAdminMessages(msgsObj) {
  const box = document.getElementById("ep-admin-messages");
  if (!box) return;

  box.innerHTML = "";
  const items = Object.entries(msgsObj || {})
    .map(([id, val]) => ({ id, ...(val || {}) }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  if (!items.length) {
    box.innerHTML = `<div class="ep-admin-empty">Pa gen mesaj nan fil konvèsasyon kliyan sa a poko.</div>`;
    return;
  }

  items.forEach((m) => {
    const sender = m.sender === "agent" ? "agent" : m.sender === "bot" ? "bot" : "user";
    const row = document.createElement("div");
    row.className = `ep-msg-row ${sender === "agent" ? "admin-self" : "client-side"}`;

    const who =
      sender === "agent"
        ? "Ajan / Admin Échanj Plus"
        : sender === "bot"
        ? "Asistan 24/7"
        : "Kliyan";

    const timeStr = formatTime(m.createdAt);
    const bubble = `
      <div class="ep-msg ${sender}">
        <div style="white-space: pre-line;">${escapeHtml(m.text || "")}</div>
        <div class="ep-msg-meta">${who}${timeStr ? ` • ${timeStr}` : ""}</div>
      </div>
    `;
    const avatar = buildAdminMessageAvatar(sender);
    row.innerHTML = sender === "agent" ? `${bubble}${avatar}` : `${avatar}${bubble}`;
    box.appendChild(row);
  });

  box.scrollTop = box.scrollHeight;
}

function syncActiveThreadHeader() {
  const titleEl = document.getElementById("ep-admin-active-client");
  const subEl = document.getElementById("ep-admin-active-sub");
  const takeBtn = document.getElementById("btn-ep-admin-take-chat");
  const botBtn = document.getElementById("btn-ep-admin-return-bot");
  const inp = document.getElementById("ep-admin-reply-input");
  const sendBtn = document.getElementById("btn-ep-admin-send");

  const hasThread = Boolean(selectedUid);
  if (takeBtn) takeBtn.disabled = !hasThread;
  if (botBtn) botBtn.disabled = !hasThread;
  if (inp) inp.disabled = !hasThread;
  if (sendBtn) sendBtn.disabled = !hasThread;

  document.querySelectorAll("[data-ep-quick-idx]").forEach((btn) => {
    btn.disabled = !hasThread;
  });

  if (!hasThread) {
    if (titleEl) titleEl.textContent = "Chwazi yon konvèsasyon kliyan";
    if (subEl) subEl.textContent = "Chak kliyan gen konvèsasyon pèsonèl li nan baz done a.";
    return;
  }

  const label = selectedMeta.clientName || selectedUid;
  const st = getStatusLabel(selectedMeta.status || "bot");
  if (titleEl) titleEl.textContent = label;
  if (subEl) subEl.textContent = `ID: ${selectedUid} • Estati: ${st}`;
}

function selectClientThread(uid, metaSnapshot = {}) {
  selectedUid = uid;
  selectedMeta = { ...metaSnapshot };
  syncActiveThreadHeader();
  renderThreadList();

  if (threadMessagesUnsub) {
    threadMessagesUnsub();
    threadMessagesUnsub = null;
  }

  resolveAdminFirebase();
  if (!rtdb || !uid) return;

  update(ref(rtdb, `chats/${uid}/meta`), {
    unreadByAdmin: 0,
    status: selectedMeta.status === "waiting_agent" ? "agent_active" : (selectedMeta.status || "agent_active")
  }).catch(() => {});

  try {
    threadMessagesUnsub = onValue(ref(rtdb, `chats/${uid}/messages`), (snap) => {
      renderAdminMessages(snap.exists() ? snap.val() : {});
    });
  } catch (err) {
    console.warn("[Échanj Plus Admin Chat] Thread listener error:", err);
  }
}

async function sendAdminReply(rawText) {
  if (sendingAdminReply || !selectedUid) return;
  const clean = String(rawText || "").trim().slice(0, 1950);
  if (!clean) return;

  sendingAdminReply = true;
  resolveAdminFirebase();

  try {
    if (!rtdb) {
      showAdminNotice("Pa gen koneksyon aktif ak baz done Firebase.");
      return;
    }
    const now = Date.now();
    const uid = selectedUid;

    await push(ref(rtdb, `chats/${uid}/messages`), {
      sender: "agent",
      agentUid: currentAdminUser?.uid || null,
      text: clean,
      createdAt: now
    });

    await update(ref(rtdb, `chats/${uid}/meta`), {
      status: "agent_active",
      lastMessage: clean,
      lastUpdated: now,
      unreadByAdmin: 0,
      unreadByUser: Number(selectedMeta.unreadByUser || 0) + 1
    });
  } catch (err) {
    console.warn("[Échanj Plus Admin Chat] Reply error:", err);
    showAdminNotice(`Erè lè w ap voye repons lan: ${err?.message || "Verifye règ admin yo"}`);
  } finally {
    sendingAdminReply = false;
  }
}

function bindAdminChatEvents() {
  if (eventsBound) return;
  eventsBound = true;

  const searchInp = document.getElementById("ep-admin-search-input");
  searchInp?.addEventListener("input", (e) => {
    searchTerm = e.target.value || "";
    renderThreadList();
  });

  document.querySelectorAll("[data-ep-admin-filter]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      activeFilter = btn.dataset.epAdminFilter || "all";
      document.querySelectorAll("[data-ep-admin-filter]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      renderThreadList();
    });
  });

  document.getElementById("ep-admin-quick-replies")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ep-quick-idx]");
    if (!btn || !selectedUid) return;
    e.preventDefault();
    e.stopPropagation();
    const idx = Number(btn.dataset.epQuickIdx);
    const preset = ADMIN_QUICK_REPLIES[idx];
    const inp = document.getElementById("ep-admin-reply-input");
    if (preset && inp) {
      inp.value = preset.text;
      inp.focus();
    }
  });

  document.getElementById("btn-ep-admin-take-chat")?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedUid || !rtdb) return;
    selectedMeta = { ...selectedMeta, status: "agent_active" };
    syncActiveThreadHeader();
    await update(ref(rtdb, `chats/${selectedUid}/meta`), {
      status: "agent_active",
      unreadByAdmin: 0
    }).catch((err) => {
      showAdminNotice(`Pa ka pran chat la: ${err?.message || "Erè"}`);
    });
  });

  document.getElementById("btn-ep-admin-return-bot")?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectedUid || !rtdb) return;
    selectedMeta = { ...selectedMeta, status: "bot" };
    syncActiveThreadHeader();
    await update(ref(rtdb, `chats/${selectedUid}/meta`), {
      status: "bot"
    }).catch((err) => {
      showAdminNotice(`Pa ka mete sou bot la: ${err?.message || "Erè"}`);
    });
  });

  const form = document.getElementById("ep-admin-reply-form");
  const inp = document.getElementById("ep-admin-reply-input");
  const sendBtn = document.getElementById("btn-ep-admin-send");

  const handleAdminSubmit = async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
    }
    if (!selectedUid || !inp) return;
    const val = inp.value;
    if (!val || !val.trim()) return;
    inp.value = "";
    inp.focus();
    await sendAdminReply(val);
  };

  form?.addEventListener("submit", handleAdminSubmit, true);
  sendBtn?.addEventListener("click", handleAdminSubmit, true);
}

function attachAllChatsListener() {
  if (allChatsUnsub) {
    allChatsUnsub();
    allChatsUnsub = null;
  }
  resolveAdminFirebase();
  if (!rtdb) return;

  try {
    allChatsUnsub = onValue(
      ref(rtdb, "chats"),
      (snap) => {
        const raw = snap.exists() ? snap.val() || {} : {};
        allThreads = Object.entries(raw)
          .map(([uid, val]) => ({
            uid,
            ...(val?.meta || {})
          }))
          .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));

        if (selectedUid) {
          const match = allThreads.find((item) => item.uid === selectedUid);
          if (match) {
            selectedMeta = { ...match };
            syncActiveThreadHeader();
          }
        }

        renderThreadList();
      },
      (err) => {
        console.warn("[Échanj Plus Admin Chat] Listener permission/read error:", err);
      }
    );
  } catch (err) {
    console.warn("[Échanj Plus Admin Chat] All chats listener error:", err);
  }
}

function initAdminChat() {
  ensureAdminChatDom();
  resolveAdminFirebase();
  bindAdminChatEvents();
  updateAdminShiftBadge();
  setInterval(updateAdminShiftBadge, 30000);
  syncActiveThreadHeader();
  attachAllChatsListener();

  if (auth) {
    onAuthStateChanged(auth, (user) => {
      currentAdminUser = user || null;
      attachAllChatsListener();
    });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAdminChat);
} else {
  initAdminChat();
}
