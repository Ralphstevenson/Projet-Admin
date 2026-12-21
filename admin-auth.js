import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  update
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

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const rtdb = getDatabase(app, firebaseConfig.databaseURL);

window.__ECHANJ_FIREBASE_APP__ = app;
window.__ECHANJ_ADMIN_APP__ = app;
window.__ECHANJ_RTDB_URL__ = firebaseConfig.databaseURL;
window.__ECHANJ_AUTH__ = auth;
window.__ECHANJ_ADMIN_AUTH__ = auth;
window.__ECHANJ_RTDB__ = rtdb;
window.__ECHANJ_ADMIN_RTDB__ = rtdb;

let pinUnlockedUid = null;
let cachedPinHash = null;

function publishAdminState(isAdmin, pinVerified, uid = "") {
  const cleanUid = String(uid || "");
  const state = {
    uid: cleanUid,
    isAdmin: Boolean(isAdmin),
    pinVerified: Boolean(pinVerified),
    isReady: () => Boolean(isAdmin && pinVerified && cleanUid)
  };
  window.__ECHANJ_ADMIN__ = state;
  window.dispatchEvent(new CustomEvent("echanj:adminState", { detail: state }));
}

publishAdminState(false, false, "");

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isPermissionDenied(err) {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return code.includes("permission_denied") || msg.includes("permission_denied") || msg.includes("permission denied");
}

function showAuthError(msg) {
  const el = document.getElementById("auth-error-msg");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideAuthError() {
  const el = document.getElementById("auth-error-msg");
  if (!el) return;
  el.textContent = "";
  el.classList.add("hidden");
}

function showSection(targetId) {
  document.querySelectorAll(".admin-section").forEach((sec) => sec.classList.add("hidden"));
  document.getElementById(targetId)?.classList.remove("hidden");

  document.querySelectorAll(".sidebar-link, .bottom-nav .nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.target === targetId);
  });

  document.getElementById("admin-sidebar")?.classList.remove("open", "active");
  document.getElementById("admin-sidebar-backdrop")?.classList.add("hidden");
}

function showPinGate(mode, uid = "") {
  publishAdminState(Boolean(uid), false, uid);
  document.getElementById("auth-screen")?.classList.add("hidden");
  document.getElementById("admin-panel")?.classList.remove("hidden");
  showSection("sec-admin-pin-gate");

  const createCard = document.getElementById("admin-pin-create-card");
  const verifyCard = document.getElementById("admin-pin-verify-card");
  createCard?.classList.toggle("hidden", mode !== "create");
  verifyCard?.classList.toggle("hidden", mode !== "verify");
}

function unlockAdminPanel(uid = auth.currentUser?.uid || "") {
  publishAdminState(true, true, uid);
  document.getElementById("auth-screen")?.classList.add("hidden");
  document.getElementById("admin-panel")?.classList.remove("hidden");
  showSection("sec-akey");
}

function showLoginScreen() {
  pinUnlockedUid = null;
  cachedPinHash = null;
  publishAdminState(false, false, "");
  document.getElementById("admin-panel")?.classList.add("hidden");
  document.getElementById("auth-screen")?.classList.remove("hidden");
}

function bindNavigation() {
  document.querySelectorAll("[data-target]").forEach((btn) => {
    if (btn.dataset.navBound) return;
    btn.dataset.navBound = "1";
    btn.addEventListener("click", () => {
      if (!auth.currentUser || pinUnlockedUid !== auth.currentUser.uid) return;
      showSection(btn.dataset.target);
    });
  });

  const sidebar = document.getElementById("admin-sidebar");
  const backdrop = document.getElementById("admin-sidebar-backdrop");

  document.getElementById("btn-toggle-sidebar")?.addEventListener("click", () => {
    sidebar?.classList.toggle("open");
    sidebar?.classList.toggle("active");
    backdrop?.classList.toggle("hidden");
  });

  const closeSidebar = () => {
    sidebar?.classList.remove("open", "active");
    backdrop?.classList.add("hidden");
  };

  document.getElementById("btn-close-sidebar")?.addEventListener("click", closeSidebar);
  backdrop?.addEventListener("click", closeSidebar);
}

function bindForms() {
  const loginForm = document.getElementById("admin-login-form");
  loginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAuthError();

    const email = (document.getElementById("admin-email")?.value || "").trim().toLowerCase();
    const password = document.getElementById("admin-password")?.value || "";
    const btn = document.getElementById("btn-login");

    if (!email || !password) return showAuthError("Antre imèl admin lan ak modpas la.");

    try {
      if (btn) btn.disabled = true;
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      const code = err?.code || "enkoni";
      showAuthError(
        code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found"
          ? "Imèl oswa modpas admin lan pa kòrèk."
          : `Erè koneksyon (${code}).`
      );
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("admin-create-pin-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("create-pin-error");
    const pin = (document.getElementById("new-admin-pin")?.value || "").trim();
    const confirmPin = (document.getElementById("confirm-admin-pin")?.value || "").trim();
    const btn = document.getElementById("btn-save-admin-pin");
    const user = auth.currentUser;

    if (!user) return;
    if (!/^\d{4,8}$/.test(pin)) {
      if (errEl) { errEl.textContent = "PIN lan dwe gen 4 a 8 chif."; errEl.classList.remove("hidden"); }
      return;
    }
    if (pin !== confirmPin) {
      if (errEl) { errEl.textContent = "De PIN yo pa idantik."; errEl.classList.remove("hidden"); }
      return;
    }

    try {
      if (btn) btn.disabled = true;
      errEl?.classList.add("hidden");
      const hash = await sha256Hex(`${user.uid}:${pin}`);
      await set(ref(rtdb, `admins/${user.uid}/pinHash`), hash);
      await update(ref(rtdb, `admins/${user.uid}`), { pinUpdatedAt: Date.now() });
      cachedPinHash = hash;
      pinUnlockedUid = user.uid;
      unlockAdminPanel(user.uid);
    } catch (err) {
      const msg = isPermissionDenied(err)
        ? `RTDB refize ekriti PIN pou UID ${user.uid}. Verifye règ admins/${user.uid}.`
        : `Erè anrejistreman PIN (${err?.code || "enkoni"}).`;
      if (errEl) { errEl.textContent = msg; errEl.classList.remove("hidden"); }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById("admin-verify-pin-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("verify-pin-error");
    const pin = (document.getElementById("verify-admin-pin")?.value || "").trim();
    const user = auth.currentUser;

    if (!user) return;
    if (!cachedPinHash) {
      if (errEl) {
        errEl.textContent = "Pa kapab verifye PIN lan paske lekti RTDB te refize.";
        errEl.classList.remove("hidden");
      }
      return;
    }

    const hash = await sha256Hex(`${user.uid}:${pin}`);
    if (hash !== cachedPinHash) {
      if (errEl) { errEl.textContent = "PIN sekirite a pa kòrèk."; errEl.classList.remove("hidden"); }
      return;
    }

    errEl?.classList.add("hidden");
    pinUnlockedUid = user.uid;
    unlockAdminPanel(user.uid);
  });

  document.getElementById("btn-logout")?.addEventListener("click", async () => {
    await signOut(auth);
    showLoginScreen();
  });
}

bindNavigation();
bindForms();

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    showLoginScreen();
    return;
  }

  publishAdminState(true, pinUnlockedUid === user.uid, user.uid);

  try {
    const snap = await get(ref(rtdb, `admins/${user.uid}/pinHash`));
    const pinHash = snap.exists() ? snap.val() : null;
    if (!pinHash) {
      showPinGate("create", user.uid);
    } else {
      cachedPinHash = pinHash;
      if (pinUnlockedUid === user.uid) {
        unlockAdminPanel(user.uid);
      } else {
        showPinGate("verify", user.uid);
      }
    }
  } catch (err) {
    console.warn("Lekti PIN admin RTDB:", err?.message || err);
    if (isPermissionDenied(err)) {
      await signOut(auth);
      showLoginScreen();
      showAuthError(
        `Aksè RTDB refize pou UID ${user.uid}. Ajoute règ admins/${user.uid} nan Firebase Realtime Database.`
      );
      return;
    }
    showPinGate("verify", user.uid);
  }
});
