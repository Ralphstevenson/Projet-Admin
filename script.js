import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set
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
const auth = getAuth(app);
const rtdb = getDatabase(app);

window.__ECHANJ_FIREBASE_APP__ = app;
window.__ECHANJ_AUTH__ = auth;
window.__ECHANJ_RTDB__ = rtdb;

const ADMIN_UID = "04XOCXY8gVO1EXImWutFPQCaenG3";
const ADMIN_EMAIL = "echanjplus@gmail.com";
const ADMIN_PIN_PATH = `users/${ADMIN_UID}/adminSecurity`;
const SESSION_PIN_KEY = `echanj_admin_pin_ok_${ADMIN_UID}`;

const authScreen = document.getElementById("auth-screen");
const adminPanel = document.getElementById("admin-panel");
const loginForm = document.getElementById("admin-login-form");
const loginBtn = document.getElementById("btn-login");
const emailInput = document.getElementById("admin-email");
const passwordInput = document.getElementById("admin-password");
const authErrorMsg = document.getElementById("auth-error-msg");
const logoutBtn = document.getElementById("btn-logout");

const pinSection = document.getElementById("sec-admin-pin-gate");
const createCard = document.getElementById("admin-pin-create-card");
const verifyCard = document.getElementById("admin-pin-verify-card");
const createPinForm = document.getElementById("admin-create-pin-form");
const verifyPinForm = document.getElementById("admin-verify-pin-form");

const newPinInput = document.getElementById("new-admin-pin");
const confirmPinInput = document.getElementById("confirm-admin-pin");
const createPinError = document.getElementById("create-pin-error");

const verifyPinInput = document.getElementById("verify-admin-pin");
const verifyPinError = document.getElementById("verify-pin-error");

let activeAdminUser = null;
let storedPinHash = null;
let pinVerified = false;
let activeSectionId = "sec-akey";

async function hashAdminPin(pin, uid) {
  const payload = new TextEncoder().encode(`${uid}:${pin}`);
  const buffer = await crypto.subtle.digest("SHA-256", payload);
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function setHidden(el, hide) {
  if (!el) return;
  el.classList.toggle("hidden", Boolean(hide));
}

function showMsg(el, msg) {
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideMsg(el) {
  if (!el) return;
  el.textContent = "";
  el.classList.add("hidden");
}

function setFormBusy(btn, busy, busyLabel) {
  if (!btn) return;
  if (!btn.dataset.defaultHtml) {
    btn.dataset.defaultHtml = btn.innerHTML;
  }
  btn.disabled = Boolean(busy);
  if (busy && busyLabel) {
    btn.innerHTML = busyLabel;
  } else {
    btn.innerHTML = btn.dataset.defaultHtml;
  }
}

function writeSessionPinMarker(hash) {
  try {
    if (!hash) {
      sessionStorage.removeItem(SESSION_PIN_KEY);
      return;
    }
    sessionStorage.setItem(SESSION_PIN_KEY, hash);
  } catch (_) {}
}

function readSessionPinMarker() {
  try {
    return sessionStorage.getItem(SESSION_PIN_KEY) || null;
  } catch (_) {
    return null;
  }
}

function emitAdminState() {
  window.dispatchEvent(
    new CustomEvent("echanj:adminState", {
      detail: {
        uid: activeAdminUser?.uid || null,
        email: activeAdminUser?.email || null,
        isAdmin: Boolean(activeAdminUser && activeAdminUser.uid === ADMIN_UID),
        pinVerified
      }
    })
  );
}

function syncAdminSections(unlocked) {
  const sections = document.querySelectorAll("#admin-panel .admin-section");
  sections.forEach((sec) => {
    if (sec.id === "sec-admin-pin-gate") {
      setHidden(sec, unlocked);
    } else if (!unlocked) {
      setHidden(sec, true);
    } else {
      setHidden(sec, sec.id !== activeSectionId);
    }
  });
}

function renderGate() {
  if (!activeAdminUser) {
    setHidden(authScreen, false);
    setHidden(adminPanel, true);
    syncAdminSections(false);
    emitAdminState();
    return;
  }

  setHidden(authScreen, true);
  setHidden(adminPanel, false);

  if (pinVerified) {
    setHidden(createCard, true);
    setHidden(verifyCard, true);
    syncAdminSections(true);
    emitAdminState();
    return;
  }

  setHidden(pinSection, false);
  syncAdminSections(false);

  if (!storedPinHash) {
    setHidden(createCard, false);
    setHidden(verifyCard, true);
  } else {
    setHidden(createCard, true);
    setHidden(verifyCard, false);
  }

  emitAdminState();
}

loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg(authErrorMsg);

  const email = String(emailInput?.value || "").trim().toLowerCase();
  const password = String(passwordInput?.value || "");

  if (!email || !password) {
    showMsg(authErrorMsg, "Tanpri antre imèl admin an ak modpas la.");
    return;
  }

  if (email !== ADMIN_EMAIL) {
    showMsg(authErrorMsg, `Itilize imèl admin ofisyèl la (${ADMIN_EMAIL}).`);
    return;
  }

  setFormBusy(loginBtn, true, '<i class="fas fa-spinner fa-spin"></i> <span>Ap konekte...</span>');

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    if (cred.user.uid !== ADMIN_UID) {
      await signOut(auth);
      showMsg(authErrorMsg, "Kont sa a pa otorize kòm admin.");
      return;
    }
    if (passwordInput) passwordInput.value = "";
  } catch (err) {
    const code = err?.code || "auth/error";
    showMsg(authErrorMsg, `Koneksyon echwe (${code}). Verifye imèl ak modpas la.`);
  } finally {
    setFormBusy(loginBtn, false);
  }
});

createPinForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg(createPinError);

  if (!activeAdminUser || activeAdminUser.uid !== ADMIN_UID) return;

  const pin1 = String(newPinInput?.value || "").trim();
  const pin2 = String(confirmPinInput?.value || "").trim();

  if (!/^\d{4,8}$/.test(pin1)) {
    showMsg(createPinError, "PIN lan dwe gen ant 4 ak 8 chif.");
    return;
  }

  if (pin1 !== pin2) {
    showMsg(createPinError, "De PIN ou antre yo pa idantik.");
    return;
  }

  const submitBtn = createPinForm.querySelector("button[type='submit']");
  setFormBusy(submitBtn, true, '<i class="fas fa-spinner fa-spin"></i> Ap anrejistre...');

  try {
    const pinHash = await hashAdminPin(pin1, activeAdminUser.uid);
    await set(ref(rtdb, ADMIN_PIN_PATH), {
      pinHash,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });

    storedPinHash = pinHash;
    pinVerified = true;
    writeSessionPinMarker(pinHash);
    if (newPinInput) newPinInput.value = "";
    if (confirmPinInput) confirmPinInput.value = "";
    renderGate();
  } catch (err) {
    const code = err?.code || "rtdb/error";
    showMsg(createPinError, `Pa reyisi anrejistre PIN lan nan Firebase (${code}).`);
  } finally {
    setFormBusy(submitBtn, false);
  }
});

verifyPinForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg(verifyPinError);

  if (!activeAdminUser || activeAdminUser.uid !== ADMIN_UID || !storedPinHash) return;

  const enteredPin = String(verifyPinInput?.value || "").trim();
  if (!enteredPin) {
    showMsg(verifyPinError, "Tanpri antre PIN admin ou.");
    return;
  }

  const submitBtn = verifyPinForm.querySelector("button[type='submit']");
  setFormBusy(submitBtn, true, '<i class="fas fa-spinner fa-spin"></i> Ap verifye...');

  try {
    const enteredHash = await hashAdminPin(enteredPin, activeAdminUser.uid);
    if (enteredHash !== storedPinHash) {
      showMsg(verifyPinError, "PIN admin an pa kòrèk.");
      return;
    }

    pinVerified = true;
    writeSessionPinMarker(storedPinHash);
    if (verifyPinInput) verifyPinInput.value = "";
    renderGate();
  } finally {
    setFormBusy(submitBtn, false);
  }
});

logoutBtn?.addEventListener("click", async () => {
  pinVerified = false;
  storedPinHash = null;
  activeAdminUser = null;
  writeSessionPinMarker(null);
  await signOut(auth);
  renderGate();
});

document.querySelectorAll(".bottom-nav .nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!pinVerified) return;
    const target = btn.dataset.target;
    if (!target) return;

    activeSectionId = target;
    document.querySelectorAll(".bottom-nav .nav-item").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    syncAdminSections(true);
  });
});

onAuthStateChanged(auth, async (user) => {
  pinVerified = false;
  storedPinHash = null;

  if (!user || user.uid !== ADMIN_UID) {
    activeAdminUser = null;
    writeSessionPinMarker(null);
    renderGate();
    return;
  }

  activeAdminUser = user;
  try {
    const snap = await get(ref(rtdb, ADMIN_PIN_PATH));
    if (snap.exists() && snap.val()?.pinHash) {
      storedPinHash = String(snap.val().pinHash);
      if (readSessionPinMarker() === storedPinHash) {
        pinVerified = true;
      }
    }
  } catch (_) {}

  renderGate();
});

window.__ECHANJ_ADMIN__ = {
  uid: ADMIN_UID,
  email: ADMIN_EMAIL,
  isReady: () => Boolean(activeAdminUser && activeAdminUser.uid === ADMIN_UID && pinVerified),
  lockSession: () => {
    pinVerified = false;
    writeSessionPinMarker(null);
    renderGate();
  }
};
