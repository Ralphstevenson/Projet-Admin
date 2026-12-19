// ==========================================
// 1. ENPÒTASYON SDK FIREBASE (v10+ ES Modules)
// ==========================================
import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  set,
  get,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

// ==========================================
// 2. KONFIGIRASYON FIREBASE (YON SÈL PÈN VERITE)
// ==========================================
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
window.__ECHANJ_RTDB_URL__ = firebaseConfig.databaseURL;
window.__ECHANJ_AUTH__ = auth;
window.__ECHANJ_RTDB__ = rtdb;
window.__ECHANJ_AUTH_READY__ = true;

// ==========================================
// 3. DONE AYITI (10 DEPATMAN + KOMIN)
// ==========================================
const HAITI_DEPARTMENTS = {
  "Artibonite": ["Les Gonaïves", "Saint-Marc", "Dessalines", "Petite-Rivière-de-l'Artibonite"],
  "Centre": ["Hinche", "Mirebalais", "Lascahobas", "Maïssade", "Saut-d'Eau"],
  "Grand'Anse": ["Jérémie", "Anse-d'Hainault", "Dame-Marie", "Corail", "Abricots", "Bonbon", "Chambellan", "Moron", "Les Irois"],
  "Nippes": ["Miragoâne", "Petit-Trou-de-Nippes", "Anse-à-Veau", "Baradères", "Fonds-des-Nègres"],
  "Nord": ["Cap-Haïtien", "Limbé", "Plaine-du-Nord", "Grande-Rivière-du-Nord", "Quartier-Morin"],
  "Nord-Est": ["Fort-Liberté", "Trou-du-Nord", "Ouanaminthe", "Ferrier"],
  "Nord-Ouest": ["Port-de-Paix", "Saint-Louis-du-Nord", "Jean-Rabel", "Môle-Saint-Nicolas"],
  "Ouest": ["Port-au-Prince", "Delmas", "Pétion-Ville", "Carrefour", "Tabarre", "Croix-des-Bouquets", "Gressier", "Léogâne", "Arcahaie"],
  "Sud": ["Les Cayes", "Aquin", "Port-Salut", "Camp-Perrin", "Chardonnières", "Les Anglais"],
  "Sud-Est": ["Jacmel", "Marigot", "Cayes-Jacmel", "Bainet", "Belle-Anse"]
};

// ==========================================
// 4. ETA GLOBAL
// ==========================================
let isBalanceHidden = false;
let currentBalanceValue = "0.00 HTG";
let currentSlide = 0;
let selectedNetwork = "";
let activeLoginMode = "phone";   // "phone" | "email"
let activeSignupMode = "phone";  // "phone" | "email"
let currentSignupStep = 1;
let resetCooldownTimer = null;
let isSigningUp = false;
let lastLoadedUid = "";

const isValidEmail = (val) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(val || "").trim());
const cleanPhone = (val) => {
  let digits = String(val || "").replace(/\D+/g, "").trim();
  if (digits.startsWith("509") && digits.length > 8) digits = digits.slice(3);
  return digits.slice(0, 8);
};

function hideLoadingOverlay() {
  const loader = document.getElementById("loading-overlay");
  if (!loader) return;
  loader.style.opacity = "0";
  setTimeout(() => { loader.style.display = "none"; }, 250);
}

function showDashboardImmediate() {
  const authContainer = document.getElementById("auth-container");
  const dashContainer = document.getElementById("dashboard-section");
  if (authContainer) authContainer.style.setProperty("display", "none", "important");
  if (dashContainer) dashContainer.style.setProperty("display", "block", "important");
  if (typeof window.showSection === "function") {
    window.showSection("paj-akey");
  } else {
    document.querySelectorAll(".app-section").forEach((sec) => {
      sec.style.display = sec.id === "paj-akey" ? "block" : "none";
    });
  }
  hideLoadingOverlay();
}

// ==========================================
// 5. PWOPARASYON FÒM (KONEKSYON & ENSKRIPSYON)
// ==========================================
function prepareLoginForm(mode) {
  activeLoginMode = mode === "email" ? "email" : "phone";
  const isEmail = activeLoginMode === "email";

  document.getElementById("mode-btn-phone")?.classList.toggle("active", !isEmail);
  document.getElementById("mode-btn-email")?.classList.toggle("active", isEmail);
  document.getElementById("mode-btn-phone")?.setAttribute("aria-selected", String(!isEmail));
  document.getElementById("mode-btn-email")?.setAttribute("aria-selected", String(isEmail));

  const phoneWrap = document.getElementById("wrap-login-phone");
  const emailWrap = document.getElementById("wrap-login-email");
  const phoneInput = document.getElementById("login-phone");
  const emailInput = document.getElementById("login-email");
  const helper = document.getElementById("login-mode-helper");

  if (phoneWrap) phoneWrap.style.display = isEmail ? "none" : "flex";
  if (emailWrap) emailWrap.style.display = isEmail ? "flex" : "none";
  if (phoneInput) phoneInput.required = !isEmail;
  if (emailInput) emailInput.required = isEmail;

  if (helper) {
    helper.textContent = isEmail
      ? "Mòd Gmail aktif: sèl kont ki te enskri ak Gmail ka konekte isit la."
      : "Mòd Nimewo aktif: sèl kont ki te enskri ak +509 ka konekte isit la.";
  }

  const cooldownBanner = document.getElementById("login-cooldown-banner");
  if (cooldownBanner && isEmail) cooldownBanner.style.display = "none";
  const loginBtn = document.getElementById("login-btn");
  if (loginBtn) loginBtn.disabled = false;

  const fraudAlert = document.getElementById("ep-fraud-blocked-alert");
  if (fraudAlert) fraudAlert.style.display = "none";
}

function prepareSignupForm(mode) {
  activeSignupMode = mode === "email" ? "email" : "phone";
  const isEmail = activeSignupMode === "email";

  document.getElementById("signup-mode-phone")?.classList.toggle("active", !isEmail);
  document.getElementById("signup-mode-email")?.classList.toggle("active", isEmail);
  document.getElementById("signup-mode-phone")?.setAttribute("aria-selected", String(!isEmail));
  document.getElementById("signup-mode-email")?.setAttribute("aria-selected", String(isEmail));

  const phoneInput = document.getElementById("signup-phone");
  const emailInput = document.getElementById("signup-email");
  const helper = document.getElementById("signup-mode-helper");

  if (phoneInput) {
    phoneInput.required = !isEmail;
    phoneInput.placeholder = isEmail
      ? "Numéro de téléphone (8 chif - pou profil)"
      : "Numéro de téléphone (8 chif - idantifyan)";
  }
  if (emailInput) {
    emailInput.required = true;
    emailInput.placeholder = isEmail
      ? "Email Gmail (idantifyan prensipal kont lan)"
      : "Email (obligatoire pou rekiperasyon)";
  }
  if (helper) {
    helper.innerHTML = isEmail
      ? "<strong>Étape 1 :</strong> Ou chwazi <strong>Gmail</strong> — apre enskripsyon, se sèl ak Gmail ou ap ka konekte."
      : "<strong>Étape 1 :</strong> Ou chwazi <strong>Nimewo +509</strong> — apre enskripsyon, se sèl ak nimewo sa a ou ap ka konekte.";
  }
}

function populateDepartmentsAndCommunes() {
  const deptSelect = document.getElementById("onb-department");
  const communeSelect = document.getElementById("onb-commune");
  if (!deptSelect || !communeSelect) return;

  if (deptSelect.options.length <= 1) {
    Object.keys(HAITI_DEPARTMENTS).forEach((dept) => {
      const opt = document.createElement("option");
      opt.value = dept;
      opt.textContent = dept;
      deptSelect.appendChild(opt);
    });
  }

  const syncCommunes = () => {
    const selectedDept = deptSelect.value;
    communeSelect.innerHTML = '<option value="">Chwazi Komin</option>';
    (HAITI_DEPARTMENTS[selectedDept] || []).forEach((com) => {
      const opt = document.createElement("option");
      opt.value = com;
      opt.textContent = com;
      communeSelect.appendChild(opt);
    });
  };

  deptSelect.removeEventListener("change", syncCommunes);
  deptSelect.addEventListener("change", syncCommunes);
}

function setStepError(message, fieldId = null) {
  document.querySelectorAll("#auth-container .input-group.ep-field-invalid").forEach((el) => {
    el.classList.remove("ep-field-invalid");
  });
  const box = document.getElementById("signup-step-error");
  const text = document.getElementById("signup-step-error-text");
  if (message && box && text) {
    text.textContent = message;
    box.style.display = "flex";
  } else if (box) {
    box.style.display = "none";
  }
  if (fieldId) {
    document.getElementById(`wrap-${fieldId}`)?.classList.add("ep-field-invalid");
    document.getElementById(fieldId)?.focus();
  }
}

function goToSignupStep(step) {
  currentSignupStep = step;
  setStepError(null, null);
  [1, 2, 3].forEach((n) => {
    const panel = document.getElementById(`ep-step-${n}`);
    if (panel) panel.style.display = n === step ? "block" : "none";
    const ind = document.querySelector(`[data-step-indicator="${n}"]`);
    if (ind) {
      ind.classList.toggle("active", n === step);
      ind.classList.toggle("done", n < step);
    }
  });
  const banner = document.getElementById("signup-step-banner");
  if (banner) banner.textContent = `INSCRIPTION • ÉTAPE ${step} / 3`;
}

function showFraudBlockedAlert(data = {}, uid = "") {
  const alertEl = document.getElementById("ep-fraud-blocked-alert");
  if (!alertEl) return;
  const reason = data.fraudReason || data.blockReason || "Kont ou bloke pou rezon sekirite / fwod.";
  const reasonEl = document.getElementById("ep-fraud-blocked-reason");
  const uidEl = document.getElementById("ep-fraud-blocked-uid");
  const waLink = document.getElementById("ep-fraud-whatsapp-link");

  if (reasonEl) reasonEl.textContent = reason;
  if (uidEl) uidEl.textContent = uid || "---";
  if (waLink) {
    waLink.href = `https://wa.me/50934132015?text=${encodeURIComponent(
      `Bonjou Échanj Plus, kont mwen (${uid}) bloke. Rezon: ${reason}`
    )}`;
  }
  alertEl.style.display = "block";
}

// ==========================================
// 6. FONKSYON GLOBAL POU UI
// ==========================================
window.showSection = function (sectionId, navElement = null) {
  document.querySelectorAll(".app-section").forEach((sec) => { sec.style.display = "none"; });
  const target = document.getElementById(sectionId);
  if (target) target.style.display = "block";
  if (navElement) {
    document.querySelectorAll(".bottom-nav .nav-item").forEach((i) => i.classList.remove("active"));
    navElement.classList.add("active");
  }
};

window.showAlert = function (message, type = "danger") {
  const alertBox = document.getElementById("alert-box");
  if (alertBox) {
    alertBox.className = `alert-msg alert-${type}`;
    alertBox.innerText = message;
    alertBox.style.display = "block";
    setTimeout(() => { alertBox.style.display = "none"; }, 5500);
  } else {
    console.warn(`[${type}] ${message}`);
  }
};

window.toggleVisibility = function (fieldId, btnEl) {
  const input = document.getElementById(fieldId);
  if (!input) return;
  const icon = btnEl?.querySelector("i");
  const isPwd = input.type === "password";
  input.type = isPwd ? "text" : "password";
  if (icon) icon.className = isPwd ? "fa-solid fa-eye" : "fa-solid fa-eye-slash";
};

window.switchToAuthTab = function (tab) {
  const authContainer = document.getElementById("auth-container");
  const loginSec = document.getElementById("login-section");
  const signupSec = document.getElementById("signup-section");
  if (authContainer && !auth.currentUser) authContainer.style.setProperty("display", "block", "important");
  if (!loginSec || !signupSec) return;

  if (tab === "signup") {
    authContainer?.setAttribute("data-auth-mode", "signup");
    loginSec.style.display = "none";
    signupSec.style.display = "block";
    prepareSignupForm(activeSignupMode);
    goToSignupStep(1);
  } else {
    authContainer?.setAttribute("data-auth-mode", "login");
    signupSec.style.display = "none";
    loginSec.style.display = "block";
    prepareLoginForm(activeLoginMode);
  }
};

window.toggleSidebar = function () {
  document.getElementById("sidebar")?.classList.toggle("active");
  document.getElementById("sidebar-overlay")?.classList.toggle("active");
};

window.toggleBalanceVisibility = function () {
  const balanceText = document.getElementById("user-balance");
  const eyeIcon = document.getElementById("eye-icon");
  if (!balanceText || !eyeIcon) return;
  isBalanceHidden = !isBalanceHidden;
  balanceText.innerText = isBalanceHidden ? "•••••• HTG" : currentBalanceValue;
  eyeIcon.className = isBalanceHidden ? "fa-solid fa-eye-slash" : "fa-solid fa-eye";
};

window.goToSlide = function (index) {
  const wrapper = document.getElementById("carousel-wrapper");
  const dots = document.querySelectorAll(".carousel-dots .dot");
  if (!wrapper) return;
  currentSlide = index;
  wrapper.style.transform = `translateX(-${index * 100}%)`;
  dots.forEach((dot, idx) => dot.classList.toggle("active", idx === index));
};

window.openFeatureModal = (id) => document.getElementById(id)?.classList.remove("hidden");
window.closeFeatureModal = (id) => document.getElementById(id)?.classList.add("hidden");
window.femenModalEchanj = () => window.closeFeatureModal("modal-confirm-echanj");
window.openDialer = (rezo) => {
  selectedNetwork = rezo;
  document.getElementById("modal-confirm-echanj")?.classList.remove("hidden");
};

// ==========================================
// 7. VALIDATION RÈG MODPAS
// ==========================================
function validatePasswordRules() {
  const phoneVal = cleanPhone(document.getElementById("signup-phone")?.value);
  const pwdVal = document.getElementById("signup-password")?.value || "";

  const rules = {
    lowercase: /[a-z]/.test(pwdVal),
    uppercase: /[A-Z]/.test(pwdVal),
    number: /[0-9]/.test(pwdVal),
    special: /[^a-zA-Z0-9]/.test(pwdVal),
    length: pwdVal.length >= 8,
    noSeqNum: !/(012|123|234|345|456|567|678|789|890)/.test(pwdVal),
    noSeqLet: !/(abc|bcd|cde|def|efg|fgh|ghi|hij|ijk|jkl|klm|lmn|mno|nop|opq|pqr|qrs|rst|stu|tuv|uvw|vwx|wxy|xyz)/i.test(pwdVal),
    noLogin: phoneVal ? !pwdVal.includes(phoneVal) : true,
    noRepeat: !/(.)\1\1/.test(pwdVal)
  };

  const ruleMap = {
    lowercase: "rule-lowercase",
    uppercase: "rule-uppercase",
    number: "rule-number",
    special: "rule-special",
    length: "rule-length",
    noSeqNum: "rule-no-seq-num",
    noSeqLet: "rule-no-seq-let",
    noLogin: "rule-no-login",
    noRepeat: "rule-no-repeat"
  };

  Object.entries(rules).forEach(([k, ok]) => {
    const el = document.getElementById(ruleMap[k]);
    if (!el) return;
    el.classList.toggle("valid", ok);
    el.classList.toggle("invalid", !ok);
    const icon = el.querySelector(".status-icon");
    if (icon) icon.innerText = ok ? "✓" : "✕";
  });

  const vals = Object.values(rules);
  const score = vals.filter(Boolean).length;
  const pct = Math.round((score / vals.length) * 100);
  const bar = document.getElementById("password-strength-bar");
  const label = document.getElementById("password-strength-label");
  if (bar) {
    bar.style.width = `${pct}%`;
    bar.style.backgroundColor = score <= 4 ? "#ef4444" : score <= 7 ? "#fbbf24" : "#00e676";
  }
  if (label) {
    label.textContent = `Fòs modpas: ${score <= 4 ? "Fèb" : score <= 7 ? "Mwayen" : "Fò"}`;
  }
}

// ==========================================
// 8. INITIALIZATION & HANDLERS
// ==========================================
function initAuth() {
  populateDepartmentsAndCommunes();
  prepareLoginForm("phone");
  prepareSignupForm("phone");

  try {
    const url = new URL(window.location.href);
    const refParam = (url.searchParams.get("ref") || "").trim().toUpperCase();
    const viewParam = (url.searchParams.get("view") || url.searchParams.get("tab") || "").toLowerCase();
    if (refParam) {
      sessionStorage.setItem("echanjplus_pending_ref", refParam);
      const refInput = document.getElementById("signup-referral");
      if (refInput && !refInput.value) refInput.value = refParam;
    }
    if (!auth.currentUser && (refParam || viewParam === "signup" || viewParam === "register" || viewParam === "enskre")) {
      window.switchToAuthTab("signup");
    }
  } catch (_) {}

  document.querySelectorAll("[data-login-mode], #mode-btn-phone, #mode-btn-email").forEach((btn) => {
    if (btn.dataset.epBound) return;
    btn.dataset.epBound = "1";
    btn.addEventListener("click", () => {
      prepareLoginForm(btn.dataset.loginMode || (btn.id === "mode-btn-email" ? "email" : "phone"));
    });
  });

  document.querySelectorAll("[data-signup-mode], #signup-mode-phone, #signup-mode-email").forEach((btn) => {
    if (btn.dataset.epBound) return;
    btn.dataset.epBound = "1";
    btn.addEventListener("click", () => {
      prepareSignupForm(btn.dataset.signupMode || (btn.id === "signup-mode-email" ? "email" : "phone"));
    });
  });

  ["signup-password", "signup-confirm-password", "signup-phone"].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.dataset.epBound) {
      el.dataset.epBound = "1";
      el.addEventListener("input", validatePasswordRules);
    }
  });

  // Modpas oubliye
  const forgotPanel = document.getElementById("forgot-password-panel");
  const btnForgot = document.getElementById("btn-forgot-password");
  if (btnForgot && !btnForgot.dataset.epBound) {
    btnForgot.dataset.epBound = "1";
    btnForgot.addEventListener("click", () => {
      if (!forgotPanel) return;
      const open = forgotPanel.style.display === "none" || !forgotPanel.style.display;
      forgotPanel.style.display = open ? "block" : "none";
      const loginEmail = (document.getElementById("login-email")?.value || "").trim();
      const resetInput = document.getElementById("reset-email-input");
      if (open && activeLoginMode === "email" && loginEmail && resetInput) resetInput.value = loginEmail;
    });
  }

  document.getElementById("btn-close-forgot-password")?.addEventListener("click", () => {
    if (forgotPanel) forgotPanel.style.display = "none";
  });

  document.getElementById("btn-send-reset-link")?.addEventListener("click", async () => {
    const email = (document.getElementById("reset-email-input")?.value || "").trim().toLowerCase();
    const statusEl = document.getElementById("reset-password-status");
    const btn = document.getElementById("btn-send-reset-link");
    if (!isValidEmail(email)) {
      if (statusEl) { statusEl.style.display = "block"; statusEl.textContent = "Mete yon adrès imèl ki valab."; }
      return;
    }
    try {
      if (btn) btn.disabled = true;
      await sendPasswordResetEmail(auth, email);
      if (statusEl) { statusEl.style.display = "block"; statusEl.textContent = `Lyen voye sou ${email}. Tcheke Inbox oswa Spam.`; }
      let sec = 45;
      clearInterval(resetCooldownTimer);
      resetCooldownTimer = setInterval(() => {
        sec -= 1;
        if (sec <= 0) {
          clearInterval(resetCooldownTimer);
          if (btn) { btn.disabled = false; btn.innerHTML = '<span class="btn-text">Voye Lyen Reyinisyalizasyon</span>'; }
        } else if (btn) {
          btn.innerHTML = `<span class="btn-text">Tann ${sec}s...</span>`;
        }
      }, 1000);
    } catch (err) {
      if (btn) btn.disabled = false;
      if (statusEl) { statusEl.style.display = "block"; statusEl.textContent = `Erè rekiperasyon (${err?.code || "enkoni"}).`; }
    }
  });

  // 1. KONEKSYON (RTDB + verrou metòd chwazi)
  const loginForm = document.getElementById("login-form");
  if (loginForm && !loginForm.dataset.epBound) {
    loginForm.dataset.epBound = "1";
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const password = document.getElementById("login-password")?.value || "";
      const phone = cleanPhone(document.getElementById("login-phone")?.value);
      const email = (document.getElementById("login-email")?.value || "").trim().toLowerCase();
      const submitBtn = document.getElementById("login-btn");

      if (!password) return window.showAlert("Tanpri antre modpas ou.");

      let authEmail = "";
      if (activeLoginMode === "email") {
        if (!isValidEmail(email)) return window.showAlert("Antre yon adrès Gmail ki valab.");
        authEmail = email;
      } else {
        if (phone.length !== 8) return window.showAlert("Antre yon nimewo telefòn 8 chif.");
        authEmail = `509${phone}@echanjplus.com`;
      }

      try {
        if (submitBtn) { submitBtn.disabled = true; submitBtn.innerHTML = '<span class="btn-text">Connexion en cours...</span>'; }
        const cred = await signInWithEmailAndPassword(auth, authEmail, password);
        if (phone) window.epResetLoginAttempts?.(phone);

        let profile = {};
        try {
          const snap = await get(ref(rtdb, `users/${cred.user.uid}`));
          profile = snap.exists() ? (snap.val() || {}) : {};
        } catch (dbErr) {
          console.warn("Lekti pwofil apre koneksyon:", dbErr?.code || dbErr?.message || dbErr);
        }

        const lockedMode = profile.authProviderMode || profile.loginMethodLocked;
        if (lockedMode && lockedMode !== activeLoginMode) {
          await signOut(auth);
          const msg = lockedMode === "email"
            ? "Kont sa a te enskri ak Gmail. Konekte sèlman ak Gmail ou."
            : "Kont sa a te enskri ak Nimewo +509. Konekte sèlman ak nimewo ou.";
          return window.showAlert(msg);
        }

        lastLoadedUid = cred.user.uid;
        showDashboardImmediate();
        window.dispatchEvent(new CustomEvent("echanj:auth-ready", { detail: { user: cred.user, profile } }));
      } catch (err) {
        if (phone) window.epRecordFailedLogin?.(phone);
        const code = err?.code || "";
        if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
          window.showAlert("Idantifyan oswa modpas la pa kòrèk. Verifye mòd la (Nimewo oswa Gmail).");
        } else if (code === "auth/too-many-requests") {
          window.showAlert("Twòp tantativ. Tann kèk minit epi eseye ankò.");
        } else {
          window.showAlert(`Erè koneksyon (${code || "enkoni"}).`);
        }
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = '<span class="btn-text">Se connecter</span>'; }
      }
    });
  }

  // 2. WIZARD 3 ETAP
  const signupNextBtn = document.getElementById("signup-btn");
  if (signupNextBtn && !signupNextBtn.dataset.epBound) {
    signupNextBtn.dataset.epBound = "1";
    signupNextBtn.addEventListener("click", () => {
      const phone = cleanPhone(document.getElementById("signup-phone")?.value);
      const email = (document.getElementById("signup-email")?.value || "").trim().toLowerCase();
      const pwd = document.getElementById("signup-password")?.value || "";
      const cpwd = document.getElementById("signup-confirm-password")?.value || "";

      if (activeSignupMode === "phone" && phone.length !== 8) {
        return setStepError("Nimewo telefòn nan dwe gen 8 chif.", "signup-phone");
      }
      if (!isValidEmail(email)) {
        return setStepError("Adrès imèl la obligatwa.", "signup-email");
      }
      if (pwd.length < 8) {
        return setStepError("Modpas la dwe gen omwen 8 karaktè.", "signup-password");
      }
      if (pwd !== cpwd) {
        return setStepError("Konfimasyon modpas la pa menm.", "signup-confirm-password");
      }

      const onbPhone = document.getElementById("onb-phone");
      if (onbPhone && !onbPhone.value && phone) onbPhone.value = phone;
      goToSignupStep(2);
    });
  }

  document.getElementById("btn-step2-back")?.addEventListener("click", () => goToSignupStep(1));
  document.getElementById("btn-step2-next")?.addEventListener("click", () => {
    const fullName = (document.getElementById("onb-fullname")?.value || "").trim();
    const phone = cleanPhone(document.getElementById("onb-phone")?.value);
    const gender = (document.getElementById("onb-gender")?.value || "").trim();
    if (fullName.length < 3) return setStepError("Antre Non Konplè w.", "onb-fullname");
    if (phone.length !== 8) return setStepError("Telefòn pwofil la dwe gen 8 chif.", "onb-phone");
    if (!gender) return setStepError("Chwazi sèks ou.", "onb-gender");
    goToSignupStep(3);
  });
  document.getElementById("btn-step3-back")?.addEventListener("click", () => goToSignupStep(2));

  // 3. ENSKRIPSYON FINAL (RTDB)
  const signupForm = document.getElementById("signup-wizard-form");
  if (signupForm && !signupForm.dataset.epBound) {
    signupForm.dataset.epBound = "1";
    signupForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const phone = cleanPhone(document.getElementById("onb-phone")?.value || document.getElementById("signup-phone")?.value);
      const email = (document.getElementById("signup-email")?.value || "").trim().toLowerCase();
      const password = document.getElementById("signup-password")?.value || "";
      const fullName = (document.getElementById("onb-fullname")?.value || "").trim();
      const gender = (document.getElementById("onb-gender")?.value || "").trim();
      const department = (document.getElementById("onb-department")?.value || "").trim();
      const commune = (document.getElementById("onb-commune")?.value || "").trim();
      const zone = (document.getElementById("onb-zone")?.value || "").trim();
      const referralCode = (
        document.getElementById("signup-referral")?.value ||
        sessionStorage.getItem("echanjplus_pending_ref") ||
        ""
      ).trim().toUpperCase();
      const submitBtn = document.getElementById("onb-submit-btn");

      if (phone.length !== 8 || !isValidEmail(email) || password.length < 8 || !fullName || !gender || !department || !commune || !zone) {
        return setStepError("Tanpri ranpli tout chan obligatwa yo.");
      }

      const authEmail = activeSignupMode === "email" ? email : `509${phone}@echanjplus.com`;

      try {
        isSigningUp = true;
        if (submitBtn) { submitBtn.disabled = true; submitBtn.innerHTML = '<span class="btn-text">Finalisation...</span>'; }

        const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
        try { await sendEmailVerification(cred.user); } catch (_) {}

        const profileData = {
          uid: cred.user.uid,
          authProviderMode: activeSignupMode,
          loginMethodLocked: activeSignupMode,
          phone,
          email,
          fullName,
          gender,
          department,
          commune,
          zone,
          referralCode: referralCode || null,
          profileCompleted: true,
          profileLocked: true,
          balance: 0.0,
          createdAt: serverTimestamp(),
          role: "user"
        };

        await set(ref(rtdb, `users/${cred.user.uid}`), profileData);

        lastLoadedUid = cred.user.uid;
        showDashboardImmediate();
        window.dispatchEvent(new CustomEvent("echanj:auth-ready", { detail: { user: cred.user, profile: profileData } }));
        window.showAlert(`Kont ou kreye ak siksè (${activeSignupMode === "email" ? email : "+509 " + phone})!`, "success");
      } catch (err) {
        const msg = err?.code === "auth/email-already-in-use"
          ? "Idantifyan sa a deja gen yon kont."
          : `Erè enskripsyon (${err?.code || "enkoni"}).`;
        setStepError(msg, activeSignupMode === "email" ? "signup-email" : "signup-phone");
        goToSignupStep(1);
      } finally {
        isSigningUp = false;
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = '<span class="btn-text">Finalize Enskripsyon</span>'; }
      }
    });
  }

  // 4. LOGOUT
  document.getElementById("logout-btn")?.addEventListener("click", async () => {
    try {
      lastLoadedUid = "";
      await signOut(auth);
      window.location.reload();
    } catch (err) {
      console.error(err);
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAuth);
} else {
  initAuth();
}

setInterval(() => {
  if (document.getElementById("carousel-wrapper")) {
    currentSlide = (currentSlide + 1) % 3;
    window.goToSlide(currentSlide);
  }
}, 4000);

// ==========================================
// 9. SUIVI ETAT KONEKSYON (RTDB)
// ==========================================
onAuthStateChanged(auth, async (user) => {
  if (isSigningUp) { hideLoadingOverlay(); return; }
  const authContainer = document.getElementById("auth-container");
  const dashContainer = document.getElementById("dashboard-section");

  if (!user) {
    lastLoadedUid = "";
    if (dashContainer) dashContainer.style.setProperty("display", "none", "important");
    if (authContainer) authContainer.style.setProperty("display", "block", "important");
    hideLoadingOverlay();
    return;
  }

  showDashboardImmediate();

  try {
    await user.getIdToken(false);
    const snap = await get(ref(rtdb, `users/${user.uid}`));
    const data = snap.exists() ? (snap.val() || {}) : {};

    const isBlocked = Boolean(
      data.fraudBlocked === true ||
      data.isBlocked === true ||
      data.blocked === true ||
      String(data.accountStatus || "").toLowerCase() === "blocked"
    );

    if (isBlocked) {
      if (dashContainer) dashContainer.style.setProperty("display", "none", "important");
      if (authContainer) authContainer.style.setProperty("display", "block", "important");
      window.switchToAuthTab("login");
      showFraudBlockedAlert(data, user.uid);
      await signOut(auth);
      hideLoadingOverlay();
      return;
    }

    const cleanNum = String(data.phone || "").replace(/\D/g, "").slice(-8);
    const phoneFormatted = cleanNum ? `+509 ${cleanNum}` : "";
    const sidebarPhone = document.getElementById("sidebar-user-phone");
    const displayPhone = document.getElementById("user-display-phone");
    if (phoneFormatted) {
      if (sidebarPhone) sidebarPhone.innerText = phoneFormatted;
      if (displayPhone) displayPhone.innerText = phoneFormatted;
    }

    currentBalanceValue = `${Number(data.balance || 0).toFixed(2)} HTG`;
    const balanceEl = document.getElementById("user-balance");
    if (balanceEl && !isBalanceHidden) balanceEl.innerText = currentBalanceValue;

    if (lastLoadedUid !== user.uid) {
      lastLoadedUid = user.uid;
      window.dispatchEvent(new CustomEvent("echanj:auth-ready", { detail: { user, profile: data } }));
    }
  } catch (e) {
    console.warn("RTDB profil warning:", e?.code || e?.message || e);
  } finally {
    hideLoadingOverlay();
  }
});
