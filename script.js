import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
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

// ============================================================
// 1. FIREBASE CONFIG (ÉCHANJ PLUS)
// ============================================================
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

// Inisyalizasyon Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const rtdb = getDatabase(app);
window.__ECHANJ_FIREBASE_APP__ = app;

// ============================================================
// 2. KONSTANS AK SEKIRITE ADMIN
// ============================================================
const ADMIN_UID = "04XOCXY8gVO1EXImWutFPQCaenG3";
const ADMIN_PIN_PATH = `users/${ADMIN_UID}/adminSecurity`;

const authScreen = document.getElementById("auth-screen");
const adminPanel = document.getElementById("admin-panel");
const loginForm = document.getElementById("admin-login-form");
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

function syncAdminSections(unlocked) {
  const mainSections = document.querySelectorAll("#admin-panel .admin-section");
  mainSections.forEach((sec) => {
    if (sec.id === "sec-admin-pin-gate") {
      setHidden(sec, unlocked);
    } else {
      setHidden(sec, !unlocked);
    }
  });

  if (unlocked) {
    const activeNav = document.querySelector(".bottom-nav .nav-item.active");
    const targetId = activeNav?.dataset?.target || "sec-akey";
    mainSections.forEach((sec) => {
      if (sec.id !== "sec-admin-pin-gate") {
        setHidden(sec, sec.id !== targetId);
      }
    });
  }
}

function renderPinGate() {
  if (!activeAdminUser) {
    setHidden(authScreen, false);
    setHidden(adminPanel, true);
    return;
  }

  setHidden(authScreen, true);
  setHidden(adminPanel, false);
  setHidden(pinSection, false);

  if (pinVerified) {
    setHidden(createCard, true);
    setHidden(verifyCard, true);
    syncAdminSections(true);
    return;
  }

  syncAdminSections(false);

  if (!storedPinHash) {
    setHidden(createCard, false);
    setHidden(verifyCard, true);
  } else {
    setHidden(createCard, true);
    setHidden(verifyCard, false);
  }
}

// ============================================================
// 3. LOGIN IMÈL + MODPAS ADMIN
// ============================================================
loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg(authErrorMsg);

  const email = (emailInput?.value || "").trim();
  const password = passwordInput?.value || "";

  if (!email || !password) {
    showMsg(authErrorMsg, "Tanpri antre imèl admin an ak modpas la.");
    return;
  }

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
    showMsg(authErrorMsg, `Koneksyon echwe (${code}). Verifye imèl, modpas ak metòd Email/Password nan Firebase.`);
  }
});

// ============================================================
// 4. KREYE PIN (1YE FWA) NAN FIREBASE
// ============================================================
createPinForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg(createPinError);

  if (!activeAdminUser || activeAdminUser.uid !== ADMIN_UID) return;

  const pin1 = (newPinInput?.value || "").trim();
  const pin2 = (confirmPinInput?.value || "").trim();

  if (!/^\d{4,8}$/.test(pin1)) {
    showMsg(createPinError, "PIN lan dwe gen ant 4 ak 8 chif.");
    return;
  }

  if (pin1 !== pin2) {
    showMsg(createPinError, "De PIN ou antre yo pa idantik.");
    return;
  }

  try {
    const pinHash = await hashAdminPin(pin1, activeAdminUser.uid);
    await set(ref(rtdb, ADMIN_PIN_PATH), {
      pinHash,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });

    storedPinHash = pinHash;
    pinVerified = true;
    if (newPinInput) newPinInput.value = "";
    if (confirmPinInput) confirmPinInput.value = "";
    renderPinGate();
  } catch (err) {
    const code = err?.code || "rtdb/error";
    showMsg(createPinError, `Pa reyisi anrejistre PIN lan nan Firebase (${code}).`);
  }
});

// ============================================================
// 5. VERIFYE PIN (TOUT LÒT FWA) KONT FIREBASE
// ============================================================
verifyPinForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg(verifyPinError);

  if (!activeAdminUser || activeAdminUser.uid !== ADMIN_UID || !storedPinHash) return;

  const enteredPin = (verifyPinInput?.value || "").trim();
  if (!enteredPin) {
    showMsg(verifyPinError, "Tanpri antre PIN admin ou.");
    return;
  }

  const enteredHash = await hashAdminPin(enteredPin, activeAdminUser.uid);
  if (enteredHash !== storedPinHash) {
    showMsg(verifyPinError, "PIN admin an pa kòrèk.");
    return;
  }

  pinVerified = true;
  if (verifyPinInput) verifyPinInput.value = "";
  renderPinGate();
});

// ============================================================
// 6. DEKONEKSYON & ETAP SESYON AUTH
// ============================================================
logoutBtn?.addEventListener("click", async () => {
  pinVerified = false;
  storedPinHash = null;
  activeAdminUser = null;
  await signOut(auth);
  renderPinGate();
});

document.querySelectorAll(".bottom-nav .nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!pinVerified) return;
    document.querySelectorAll(".bottom-nav .nav-item").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    syncAdminSections(true);
  });
});

onAuthStateChanged(auth, async (user) => {
  pinVerified = false;
  storedPinHash = null;

  if (!user || user.uid !== ADMIN_UID) {
    activeAdminUser = null;
    renderPinGate();
    return;
  }

  activeAdminUser = user;
  try {
    const snap = await get(ref(rtdb, ADMIN_PIN_PATH));
    if (snap.exists() && snap.val()?.pinHash) {
      storedPinHash = String(snap.val().pinHash);
    }
  } catch (_) {}

  renderPinGate();
});
