import { getApp, getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  onValue,
  runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

// ==========================================
// 1. REKIPERE APP, AUTH & RTDB DEPI GWO JS LA
// ==========================================
function getMainFirebaseApp() {
  if (typeof window !== "undefined" && window.__ECHANJ_FIREBASE_APP__) {
    return window.__ECHANJ_FIREBASE_APP__;
  }
  if (getApps().length > 0) {
    const existing = getApp();
    if (typeof window !== "undefined") window.__ECHANJ_FIREBASE_APP__ = existing;
    return existing;
  }
  if (typeof window !== "undefined" && window.__ECHANJ_FIREBASE_CONFIG__?.apiKey) {
    const created = initializeApp(window.__ECHANJ_FIREBASE_CONFIG__);
    window.__ECHANJ_FIREBASE_APP__ = created;
    return created;
  }
  return null;
}

function getMainRtdb(appInstance) {
  if (typeof window !== "undefined" && window.__ECHANJ_RTDB__) {
    return window.__ECHANJ_RTDB__;
  }
  if (!appInstance) return null;

  const dbUrl =
    appInstance?.options?.databaseURL ||
    (typeof window !== "undefined" ? window.__ECHANJ_FIREBASE_CONFIG__?.databaseURL : "") ||
    "";

  const db = dbUrl ? getDatabase(appInstance, dbUrl) : getDatabase(appInstance);
  if (typeof window !== "undefined") {
    window.__ECHANJ_RTDB__ = db;
  }
  return db;
}

let app = getMainFirebaseApp();
let auth = app ? getAuth(app) : null;
let rtdb = getMainRtdb(app);

function ensureFirebaseReady() {
  if (!app) app = getMainFirebaseApp();
  if (app && !auth) auth = getAuth(app);
  if (app && !rtdb) rtdb = getMainRtdb(app);
  return Boolean(app && rtdb);
}

function getOperatorUid() {
  return auth?.currentUser?.uid || "admin";
}

function formatFirebaseError(err, fallbackMsg = "Operasyon an pa pase.") {
  const code = err?.code || "";
  if (code.includes("PERMISSION_DENIED") || code.includes("permission-denied")) {
    return "Aksè refize pa Rules RTDB la. Verifye w konekte kòm admin (role: 'admin').";
  }
  return err?.message ? `${fallbackMsg} (${err.message})` : fallbackMsg;
}

// ==========================================
// 2. FONKSYON BALANS & KADO JENERAL
// ==========================================
function roundHtg(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(2));
}

export function formatAgentHtg(val) {
  return `${roundHtg(val).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} HTG`;
}

export async function adjustClientBalance(uid, deltaAmount, reason = "Ajisteman ajan") {
  if (!ensureFirebaseReady()) {
    return { ok: false, message: "Firebase poko pare depi script prensipal la." };
  }

  const cleanUid = String(uid || "").trim();
  const delta = roundHtg(deltaAmount);

  if (!cleanUid) return { ok: false, message: "UID kliyan an pa valab." };
  if (!delta || delta === 0) return { ok: false, message: "Antre yon montan ki diferan de 0." };

  const userRef = ref(rtdb, `users/${cleanUid}`);
  const snap = await get(userRef);
  if (!snap.exists()) return { ok: false, message: "Kliyan sa a pa jwenn nan baz done a." };

  let nextBalance = 0;
  const txRes = await runTransaction(ref(rtdb, `users/${cleanUid}/balance`), (currentVal) => {
    const cur = roundHtg(currentVal || 0);
    const updated = roundHtg(cur + delta);
    if (updated < 0) return;
    nextBalance = updated;
    return updated;
  });

  if (!txRes.committed) {
    return { ok: false, message: "Balans kliyan an pa ase pou retire montan sa a oswa tranzaksyon an pa valide." };
  }

  await update(userRef, {
    balanceUpdatedAt: Date.now(),
    balanceUpdatedBy: getOperatorUid(),
    lastBalanceNote: String(reason || "Ajisteman ajan").trim()
  });

  return {
    ok: true,
    uid: cleanUid,
    balance: nextBalance,
    message: `Nouvo balans lan se ${formatAgentHtg(nextBalance)}.`
  };
}

export async function setClientExactBalance(uid, exactBalance, reason = "Balans fikse pa ajan") {
  if (!ensureFirebaseReady()) {
    return { ok: false, message: "Firebase poko pare depi script prensipal la." };
  }

  const cleanUid = String(uid || "").trim();
  const target = roundHtg(exactBalance);

  if (!cleanUid) return { ok: false, message: "UID kliyan an pa valab." };
  if (!Number.isFinite(target) || target < 0) {
    return { ok: false, message: "Balans lan dwe 0 oswa plis." };
  }

  const userRef = ref(rtdb, `users/${cleanUid}`);
  const snap = await get(userRef);
  if (!snap.exists()) return { ok: false, message: "Kliyan sa a pa jwenn nan baz done a." };

  await update(userRef, {
    balance: target,
    balanceUpdatedAt: Date.now(),
    balanceUpdatedBy: getOperatorUid(),
    lastBalanceNote: String(reason || "Balans fikse pa ajan").trim()
  });

  return {
    ok: true,
    uid: cleanUid,
    balance: target,
    message: `Balans kliyan an mete sou ${formatAgentHtg(target)}.`
  };
}

export async function sendGeneralGiftToAllUsers(giftAmount, giftNote = "Kado bonis Echanj Plus") {
  if (!ensureFirebaseReady()) {
    return { ok: false, message: "Firebase poko pare depi script prensipal la." };
  }

  const amount = roundHtg(giftAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, message: "Montan kado a dwe pi gwo pase 0 HTG." };
  }

  const usersSnap = await get(ref(rtdb, "users"));
  if (!usersSnap.exists()) {
    return { ok: false, message: "Pa gen okenn itilizatè jwenn nan baz done a." };
  }

  const allUids = [];
  usersSnap.forEach((child) => {
    if (child.key) allUids.push(child.key);
  });

  if (allUids.length === 0) {
    return { ok: false, message: "Lis itilizatè yo vid." };
  }

  const giftId = `gift_${Date.now()}`;
  const cleanNote = String(giftNote || "Kado bonis Echanj Plus").trim();
  const sentAt = Date.now();
  const senderUid = getOperatorUid();

  let creditedCount = 0;
  const failedUids = [];

  for (const uid of allUids) {
    try {
      const claimRef = ref(rtdb, `users/${uid}/receivedGifts/${giftId}`);
      const existingClaim = await get(claimRef);
      if (existingClaim.exists()) {
        creditedCount += 1;
        continue;
      }

      const txRes = await runTransaction(ref(rtdb, `users/${uid}/balance`), (currentVal) => {
        const cur = roundHtg(currentVal || 0);
        return roundHtg(cur + amount);
      });

      if (txRes.committed) {
        await set(claimRef, {
          giftId,
          amount,
          note: cleanNote,
          sentAt,
          sentBy: senderUid
        });
        await update(ref(rtdb, `users/${uid}`), {
          lastGiftAmount: amount,
          lastGiftNote: cleanNote,
          lastGiftAt: sentAt
        });
        creditedCount += 1;
      } else {
        failedUids.push(uid);
      }
    } catch (err) {
      console.warn(`Erè kado pou itilizatè ${uid}:`, err);
      failedUids.push(uid);
    }
  }

  await set(ref(rtdb, `adminGifts/${giftId}`), {
    giftId,
    amountPerUser: amount,
    note: cleanNote,
    totalUsers: allUids.length,
    creditedCount,
    failedCount: failedUids.length,
    sentAt,
    sentBy: senderUid
  });

  const totalDistributed = roundHtg(amount * creditedCount);
  return {
    ok: true,
    giftId,
    creditedCount,
    totalUsers: allUids.length,
    totalDistributed,
    failedUids,
    message: `Kado ${formatAgentHtg(amount)} voye bay ${creditedCount}/${allUids.length} itilizatè (Total: ${formatAgentHtg(totalDistributed)}).`
  };
}

// ==========================================
// 3. SIDEBAR, SEKSYON & UI TOUT 4 PATI YO
// ==========================================
let accountsMap = {};
let selectedUid = null;
let searchQuery = "";
let usersUnsub = null;
let systemNumbersUnsub = null;
let authObserverAttached = false;

const sidebarEl = document.getElementById("admin-sidebar");
const sidebarBackdropEl = document.getElementById("admin-sidebar-backdrop");
const toggleSidebarBtn = document.getElementById("btn-toggle-sidebar");
const closeSidebarBtn = document.getElementById("btn-close-sidebar");

const totalUsersBadge = document.getElementById("agent-total-users-badge");
const accountsListEl = document.getElementById("agent-accounts-list");
const searchInputEl = document.getElementById("agent-account-search");
const selectedPanelEl = document.getElementById("agent-selected-account-panel");
const selNameEl = document.getElementById("sel-acc-name");
const selMetaEl = document.getElementById("sel-acc-meta");
const selExtraEl = document.getElementById("sel-acc-extra");
const selBalanceEl = document.getElementById("sel-acc-balance");

const amtInput = document.getElementById("agent-balance-amount");
const reasonInput = document.getElementById("agent-balance-reason");
const clientStatus = document.getElementById("agent-client-balance-status");

const fraudSelectEl = document.getElementById("agent-fraud-user-select");
const fraudReasonEl = document.getElementById("agent-fraud-reason");
const fraudStatusEl = document.getElementById("agent-fraud-status");

const digicelInput = document.getElementById("admin-minit-digicel");
const natcomInput = document.getElementById("admin-minit-natcom");
const numbersStatusEl = document.getElementById("admin-minit-numbers-status");

const giftAmtInput = document.getElementById("agent-gift-amount");
const giftNoteInput = document.getElementById("agent-gift-note");
const giftStatus = document.getElementById("agent-gift-status");

function setMsg(el, text, isError = false) {
  if (!el) return;
  el.textContent = text;
  el.dataset.state = isError ? "error" : "success";
}

function cleanPhoneNumber(raw) {
  return String(raw || "").replace(/\s+/g, "").trim();
}

function setSidebarOpen(open) {
  sidebarEl?.classList.toggle("is-open", open);
  sidebarBackdropEl?.classList.toggle("hidden", !open);
}

function activateAdminSection(targetId) {
  if (!targetId) return;
  document.querySelectorAll(".admin-section").forEach((sec) => {
    sec.classList.toggle("hidden", sec.id !== targetId);
  });
  document.querySelectorAll(".sidebar-link, .bottom-nav .nav-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.target === targetId);
  });
  setSidebarOpen(false);
}

toggleSidebarBtn?.addEventListener("click", () => {
  setSidebarOpen(!sidebarEl?.classList.contains("is-open"));
});

closeSidebarBtn?.addEventListener("click", () => setSidebarOpen(false));
sidebarBackdropEl?.addEventListener("click", () => setSidebarOpen(false));

document.querySelectorAll(".sidebar-link[data-target]").forEach((btn) => {
  btn.addEventListener("click", () => activateAdminSection(btn.dataset.target));
});

document.querySelectorAll(".bottom-nav .nav-item[data-target]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const t = btn.dataset.target;
    document.querySelectorAll(".sidebar-link").forEach((s) => {
      s.classList.toggle("active", s.dataset.target === t);
    });
  });
});

function getAccountLabel(uid, u) {
  const name = u.fullName || u.name || "San non";
  const phone = u.phone ? `+509 ${u.phone}` : "";
  return `${name}${phone ? ` (${phone})` : ""} — ${uid}`;
}

function renderSelectedPanel() {
  if (!selectedUid || !accountsMap[selectedUid]) {
    selectedPanelEl?.classList.add("hidden");
    return;
  }
  const u = accountsMap[selectedUid];
  selectedPanelEl?.classList.remove("hidden");
  if (selNameEl) selNameEl.textContent = u.fullName || u.name || "Itilizatè san non";
  if (selMetaEl) {
    selMetaEl.textContent = `Tel: ${u.phone ? `+509 ${u.phone}` : "--"} • UID: ${selectedUid}`;
  }
  if (selExtraEl) {
    const loc = [u.departman, u.komin, u.zon].filter(Boolean).join(", ");
    const statusTxt = u.isBlocked ? `BLOKE (${u.blockedReason || "Fwod"})` : "AKTIF";
    selExtraEl.textContent = `Estati: ${statusTxt}${loc ? ` • Zòn: ${loc}` : ""}${u.referralCode ? ` • Kòd: ${u.referralCode}` : ""}`;
  }
  if (selBalanceEl) selBalanceEl.textContent = formatAgentHtg(u.balance || 0);
}

function renderAccountsAndFraudSelect() {
  const allEntries = Object.entries(accountsMap);
  if (totalUsersBadge) {
    totalUsersBadge.textContent = `${allEntries.length} kont`;
  }

  const filteredEntries = allEntries.filter(([uid, u]) => {
    if (!searchQuery) return true;
    const hay = `${uid} ${u.fullName || ""} ${u.name || ""} ${u.phone || ""} ${u.referralCode || ""}`.toLowerCase();
    return hay.includes(searchQuery.toLowerCase());
  });

  if (accountsListEl) {
    if (!filteredEntries.length) {
      accountsListEl.innerHTML = `<p class="agent-muted">Pa gen okenn kont ki koresponn.</p>`;
    } else {
      accountsListEl.innerHTML = filteredEntries
        .map(([uid, u]) => {
          const isSel = uid === selectedUid;
          const badge = u.isBlocked
            ? `<span class="badge-blocked">BLOKE</span>`
            : `<span class="badge-active">AKTIF</span>`;
          return `
            <button type="button" class="agent-account-item ${isSel ? "is-selected" : ""}" data-select-uid="${uid}">
              <div>
                <strong>${u.fullName || u.name || "San non"}</strong> ${badge}
                <div class="agent-muted">${u.phone ? `+509 ${u.phone}` : uid} • UID: ${uid.slice(0, 10)}...</div>
              </div>
              <strong class="highlight-green">${formatAgentHtg(u.balance || 0)}</strong>
            </button>
          `;
        })
        .join("");
    }
  }

  if (fraudSelectEl) {
    const prevVal = selectedUid || fraudSelectEl.value;
    fraudSelectEl.innerHTML =
      `<option value="">-- Chwazi yon kont --</option>` +
      allEntries
        .map(([uid, u]) => `<option value="${uid}">${getAccountLabel(uid, u)}${u.isBlocked ? " [BLOKE]" : ""}</option>`)
        .join("");
    if (prevVal && accountsMap[prevVal]) {
      fraudSelectEl.value = prevVal;
    }
  }

  renderSelectedPanel();
}

function selectUserAccount(uid) {
  if (!uid || !accountsMap[uid]) return;
  selectedUid = uid;
  if (fraudSelectEl) fraudSelectEl.value = uid;
  renderAccountsAndFraudSelect();
}

function detachRealtimeListeners() {
  if (usersUnsub) {
    try { usersUnsub(); } catch (_) {}
    usersUnsub = null;
  }
  if (systemNumbersUnsub) {
    try { systemNumbersUnsub(); } catch (_) {}
    systemNumbersUnsub = null;
  }
}

function attachRealtimeListeners() {
  if (!ensureFirebaseReady()) return;
  detachRealtimeListeners();

  usersUnsub = onValue(
    ref(rtdb, "users"),
    (snap) => {
      const next = {};
      if (snap.exists()) {
        snap.forEach((child) => {
          next[child.key] = child.val() || {};
        });
      }
      accountsMap = next;
      if (selectedUid && !accountsMap[selectedUid]) {
        selectedUid = null;
      }
      renderAccountsAndFraudSelect();
    },
    (err) => {
      console.warn("Erè lekti RTDB users admin:", err);
      setMsg(clientStatus, formatFirebaseError(err, "Pa ka chaje lis kont yo."), true);
    }
  );

  systemNumbersUnsub = onValue(
    ref(rtdb, "settings/systemNumbers"),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.val() || {};
      if (digicelInput && document.activeElement !== digicelInput && data.digicel !== undefined) {
        digicelInput.value = data.digicel || "";
      }
      if (natcomInput && document.activeElement !== natcomInput && data.natcom !== undefined) {
        natcomInput.value = data.natcom || "";
      }
    },
    (err) => {
      console.warn("Erè lekti nimewo sistèm:", err);
    }
  );
}

function initAdminAuthSync() {
  if (authObserverAttached) return;
  if (!ensureFirebaseReady() || !auth) return;
  authObserverAttached = true;

  onAuthStateChanged(auth, (adminUser) => {
    if (adminUser) {
      attachRealtimeListeners();
    } else {
      detachRealtimeListeners();
      accountsMap = {};
      selectedUid = null;
      renderAccountsAndFraudSelect();
    }
  });
}

let bootAttempts = 0;
const bootTimer = setInterval(() => {
  bootAttempts += 1;
  initAdminAuthSync();
  if (authObserverAttached || bootAttempts >= 40) {
    clearInterval(bootTimer);
  }
}, 250);

searchInputEl?.addEventListener("input", (e) => {
  searchQuery = e.target.value.trim();
  renderAccountsAndFraudSelect();
});

accountsListEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-select-uid]");
  if (!btn) return;
  selectUserAccount(btn.dataset.selectUid);
});

fraudSelectEl?.addEventListener("change", (e) => {
  if (e.target.value) selectUserAccount(e.target.value);
});

document.getElementById("btn-agent-add-bal")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const targetUid = selectedUid || fraudSelectEl?.value;
  const amount = Number(amtInput?.value);
  if (!targetUid || !Number.isFinite(amount) || amount <= 0) {
    setMsg(clientStatus, "Chwazi yon kont nan lis la epi antre yon montan pozitif.", true);
    return;
  }
  btn.disabled = true;
  try {
    const res = await adjustClientBalance(targetUid, amount, reasonInput?.value.trim() || "Ajoute balans");
    setMsg(clientStatus, res.message, !res.ok);
  } catch (err) {
    setMsg(clientStatus, formatFirebaseError(err, "Erè ajisteman balans."), true);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("btn-agent-sub-bal")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const targetUid = selectedUid || fraudSelectEl?.value;
  const amount = Number(amtInput?.value);
  if (!targetUid || !Number.isFinite(amount) || amount <= 0) {
    setMsg(clientStatus, "Chwazi yon kont nan lis la epi antre yon montan pozitif.", true);
    return;
  }
  btn.disabled = true;
  try {
    const res = await adjustClientBalance(targetUid, -Math.abs(amount), reasonInput?.value.trim() || "Retire balans");
    setMsg(clientStatus, res.message, !res.ok);
  } catch (err) {
    setMsg(clientStatus, formatFirebaseError(err, "Erè retrè balans."), true);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("btn-agent-set-bal")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const targetUid = selectedUid || fraudSelectEl?.value;
  const exact = Number(amtInput?.value);
  if (!targetUid || amtInput?.value === "" || !Number.isFinite(exact) || exact < 0) {
    setMsg(clientStatus, "Chwazi yon kont nan lis la epi antre yon balans valab.", true);
    return;
  }
  btn.disabled = true;
  try {
    const res = await setClientExactBalance(targetUid, exact, reasonInput?.value.trim() || "Balans fikse");
    setMsg(clientStatus, res.message, !res.ok);
  } catch (err) {
    setMsg(clientStatus, formatFirebaseError(err, "Erè fikse balans."), true);
  } finally {
    btn.disabled = false;
  }
});

async function setFraudState(blocked) {
  if (!ensureFirebaseReady()) {
    setMsg(fraudStatusEl, "Firebase poko pare depi script prensipal la.", true);
    return;
  }
  const targetUid = fraudSelectEl?.value || selectedUid;
  if (!targetUid || !accountsMap[targetUid]) {
    setMsg(fraudStatusEl, "Chwazi yon kont anvan.", true);
    return;
  }
  const reason = fraudReasonEl?.value.trim() || (blocked ? "Kont bloke pou fwod" : "Kont debloke");
  try {
    await update(ref(rtdb, `users/${targetUid}`), {
      isBlocked: blocked,
      blockedReason: blocked ? reason : "",
      blockedAt: blocked ? Date.now() : 0,
      blockedBy: getOperatorUid()
    });
    setMsg(fraudStatusEl, blocked ? `Kont ${targetUid} bloke avèk siksè.` : `Kont ${targetUid} debloke.`);
  } catch (err) {
    setMsg(fraudStatusEl, formatFirebaseError(err, "Erè blokaj."), true);
  }
}

document.getElementById("btn-agent-block-user")?.addEventListener("click", () => setFraudState(true));
document.getElementById("btn-agent-unblock-user")?.addEventListener("click", () => setFraudState(false));

document.getElementById("btn-save-minit-numbers")?.addEventListener("click", async (e) => {
  if (!ensureFirebaseReady()) {
    setMsg(numbersStatusEl, "Firebase poko pare depi script prensipal la.", true);
    return;
  }
  const btn = e.currentTarget;
  const digicel = cleanPhoneNumber(digicelInput?.value);
  const natcom = cleanPhoneNumber(natcomInput?.value);

  if (!digicel && !natcom) {
    setMsg(numbersStatusEl, "Antre omwen nimewo Digicel oswa Natcom lan.", true);
    return;
  }

  btn.disabled = true;
  setMsg(numbersStatusEl, "N ap mete nimewo yo ajou...");

  try {
    await update(ref(rtdb, "settings/systemNumbers"), {
      digicel,
      natcom,
      updatedAt: Date.now(),
      updatedBy: getOperatorUid()
    });
    setMsg(numbersStatusEl, "Nimewo Digicel ak Natcom yo mete ajou avèk siksè!");
  } catch (err) {
    setMsg(numbersStatusEl, formatFirebaseError(err, "Erè pandan n ap sove."), true);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("btn-agent-send-gift")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const giftAmount = Number(giftAmtInput?.value);
  const note = giftNoteInput?.value.trim() || "Kado bonis Echanj Plus";

  if (!Number.isFinite(giftAmount) || giftAmount <= 0) {
    setMsg(giftStatus, "Antre yon montan kado ki pi gwo pase 0 HTG.", true);
    return;
  }

  if (!confirm(`Konfime: Voye ${formatAgentHtg(giftAmount)} kòm kado bay TOUT itilizatè Echanj Plus kounye a?`)) {
    return;
  }

  btn.disabled = true;
  setMsg(giftStatus, "N ap voye kado a bay tout itilizatè yo...");

  try {
    const res = await sendGeneralGiftToAllUsers(giftAmount, note);
    setMsg(giftStatus, res.message, !res.ok);
  } catch (err) {
    setMsg(giftStatus, formatFirebaseError(err, "Erè kado jeneral."), true);
  } finally {
    btn.disabled = false;
  }
});

if (typeof window !== "undefined") {
  window.AgentBalanceGift = {
    adjustClientBalance,
    setClientExactBalance,
    sendGeneralGiftToAllUsers,
    formatAgentHtg
  };
}
