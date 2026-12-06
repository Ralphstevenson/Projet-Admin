import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  set,
  update,
  remove,
  onValue
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const RTDB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";
const AGENTS_PATH = "field_agents";

let agentsCache = [];
let searchFilter = "";
let statusFilter = "all";
let toastTimer = null;
let dbListenerUnsub = null;
let boundDbInstance = null;
let isSaving = false;

function getGlobalScope() {
  return typeof globalThis !== "undefined" ? globalThis : window;
}

function resolveAdminRtdb() {
  const g = getGlobalScope();

  const directCandidates = [
    g.__ECHANJ_ADMIN_RTDB__,
    g.__ECHANJ_RTDB__,
    g.adminDb,
    g.rtdb,
    g.db
  ];

  for (const cand of directCandidates) {
    if (cand && typeof cand === "object" && typeof cand.ref !== "function" && cand._repoInternal) {
      return cand;
    }
  }

  let app = null;
  try {
    if (g.__ECHANJ_FIREBASE_APP__?.options) {
      app = g.__ECHANJ_FIREBASE_APP__;
    } else if (g.firebaseApp?.options) {
      app = g.firebaseApp;
    } else if (getApps().length > 0) {
      app = getApp();
    } else if (g.__ECHANJ_FIREBASE_CONFIG__?.apiKey) {
      app = initializeApp({ databaseURL: RTDB_URL, ...g.__ECHANJ_FIREBASE_CONFIG__ });
    } else if (g.firebaseConfig?.apiKey) {
      app = initializeApp({ databaseURL: RTDB_URL, ...g.firebaseConfig });
    } else {
      app = initializeApp(
        { apiKey: "AIzaSyDummyKeyForPublicAdmin", databaseURL: RTDB_URL },
        "ep-admin-field-agents"
      );
    }
  } catch (_) {
    app = getApps()[0] || initializeApp(
      { apiKey: "AIzaSyDummyKeyForPublicAdmin", databaseURL: RTDB_URL },
      "ep-admin-field-agents"
    );
  }

  const hasUrl = Boolean(app?.options && app.options.databaseURL);
  const instance = hasUrl ? getDatabase(app) : getDatabase(app, RTDB_URL);
  g.__ECHANJ_ADMIN_RTDB__ = instance;
  return instance;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "AJ";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function isValidHttpUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(String(url).trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function updatePhotoPreview(rawUrl) {
  const imgEl = document.getElementById("ep-photo-preview-img");
  const iconEl = document.getElementById("ep-photo-preview-icon");
  if (!imgEl || !iconEl) return;

  const cleanUrl = String(rawUrl || "").trim();
  if (!isValidHttpUrl(cleanUrl)) {
    imgEl.style.display = "none";
    imgEl.removeAttribute("src");
    iconEl.style.display = "inline-block";
    return;
  }

  imgEl.onload = () => {
    imgEl.style.display = "block";
    iconEl.style.display = "none";
  };
  imgEl.onerror = () => {
    imgEl.style.display = "none";
    iconEl.style.display = "inline-block";
  };
  imgEl.src = cleanUrl;
}

function showToast(message, type = "success") {
  const toastEl = document.getElementById("ep-admin-toast");
  if (!toastEl) {
    window.alert(message);
    return;
  }

  toastEl.textContent = message;
  toastEl.className = `ep-admin-toast ${type === "error" ? "is-error" : "is-success"}`;
  toastEl.style.display = "block";

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.style.display = "none";
  }, 5000);
}

function getSelectedServices() {
  const checked = Array.from(document.querySelectorAll(".agent-service-cb:checked")).map(
    (cb) => cb.value.trim()
  );
  const customRaw = document.getElementById("agent-custom-services")?.value || "";
  const customList = customRaw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  return Array.from(new Set([...checked, ...customList].filter(Boolean)));
}

function setFormServices(services) {
  const list = Array.isArray(services)
    ? services.map((s) => String(s).trim())
    : String(services || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

  const presetValues = Array.from(document.querySelectorAll(".agent-service-cb")).map((cb) => cb.value);

  document.querySelectorAll(".agent-service-cb").forEach((cb) => {
    cb.checked = list.some((item) => item.toLowerCase() === cb.value.toLowerCase());
  });

  const extraServices = list.filter(
    (item) => !presetValues.some((preset) => preset.toLowerCase() === item.toLowerCase())
  );
  const customInput = document.getElementById("agent-custom-services");
  if (customInput) customInput.value = extraServices.join(", ");
}

function resetAgentForm() {
  const editIdEl = document.getElementById("agent-edit-id");
  const formEl = document.getElementById("ep-agent-form");
  if (editIdEl) editIdEl.value = "";
  if (formEl) formEl.reset();

  updatePhotoPreview("");

  const hoursEl = document.getElementById("agent-hours");
  const availEl = document.getElementById("agent-available");
  const activeEl = document.getElementById("agent-active");
  if (hoursEl) hoursEl.value = "8h00 AM – 8h00 PM";
  if (availEl) availEl.checked = true;
  if (activeEl) activeEl.checked = true;

  setFormServices(["Minit Digicel", "Minit Natcom", "Plan Entènèt"]);

  const titleEl = document.getElementById("ep-form-title");
  const btnTextEl = document.getElementById("ep-submit-btn-text");
  const badgeEl = document.getElementById("ep-edit-badge");
  const cancelBtn = document.getElementById("ep-cancel-edit-btn");

  if (titleEl) titleEl.innerHTML = '<i class="fas fa-user-plus"></i> Anrejistre Yon Ajan Teren';
  if (btnTextEl) btnTextEl.textContent = "Anrejistre Ajan an";
  if (badgeEl) badgeEl.style.display = "none";
  if (cancelBtn) cancelBtn.style.display = "none";
}

function populateFormForEdit(agentId) {
  const agent = agentsCache.find((item) => item.id === agentId);
  if (!agent) return;

  document.getElementById("agent-edit-id").value = agent.id;
  document.getElementById("agent-fullname").value = agent.fullName || "";

  const photoInput = document.getElementById("agent-photo-url");
  if (photoInput) {
    photoInput.value = agent.photoUrl || "";
    updatePhotoPreview(agent.photoUrl || "");
  }

  document.getElementById("agent-phone").value = agent.phone || "";
  document.getElementById("agent-whatsapp").value = agent.whatsapp || "";
  document.getElementById("agent-zone").value = agent.zone || "";
  document.getElementById("agent-city").value = agent.city || "";
  document.getElementById("agent-address").value = agent.address || "";
  document.getElementById("agent-hours").value = agent.hours || "8h00 AM – 8h00 PM";
  document.getElementById("agent-available").checked = agent.available !== false;
  document.getElementById("agent-active").checked = agent.active !== false;
  setFormServices(agent.services);

  document.getElementById("ep-form-title").innerHTML =
    '<i class="fas fa-user-pen"></i> Modifye Ajan Teren';
  document.getElementById("ep-submit-btn-text").textContent = "Sove Modifikasyon";
  document.getElementById("ep-edit-badge").style.display = "inline-block";
  document.getElementById("ep-cancel-edit-btn").style.display = "inline-flex";

  document.getElementById("ep-agent-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function updateStats(list) {
  const total = list.length;
  const inactive = list.filter((a) => a.active === false).length;
  const online = list.filter((a) => a.active !== false && a.available !== false).length;
  const offline = list.filter((a) => a.active !== false && a.available === false).length;

  const elTotal = document.getElementById("stat-total-agents");
  const elOnline = document.getElementById("stat-online-agents");
  const elOffline = document.getElementById("stat-offline-agents");
  const elInactive = document.getElementById("stat-inactive-agents");

  if (elTotal) elTotal.textContent = String(total);
  if (elOnline) elOnline.textContent = String(online);
  if (elOffline) elOffline.textContent = String(offline);
  if (elInactive) elInactive.textContent = String(inactive);
}

function renderAdminAgents() {
  const listEl = document.getElementById("ep-admin-agents-list");
  const countEl = document.getElementById("ep-admin-list-count");
  if (!listEl) return;

  const q = searchFilter.toLowerCase().trim();

  const filtered = agentsCache.filter((agent) => {
    const isActive = agent.active !== false;
    const isAvailable = agent.available !== false;

    if (statusFilter === "available" && (!isActive || !isAvailable)) return false;
    if (statusFilter === "unavailable" && (!isActive || isAvailable)) return false;
    if (statusFilter === "inactive" && isActive) return false;

    if (!q) return true;
    const hay = `${agent.fullName || ""} ${agent.phone || ""} ${agent.whatsapp || ""} ${agent.zone || ""} ${agent.city || ""} ${agent.address || ""}`.toLowerCase();
    return hay.includes(q);
  });

  if (countEl) countEl.textContent = String(filtered.length);

  if (!filtered.length) {
    listEl.innerHTML = `<div class="ep-admin-empty">Pa gen ajan teren ki koresponn ak filtè sa a.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((agent) => {
      const isActive = agent.active !== false;
      const isAvailable = agent.available !== false;
      const hasPhoto = isValidHttpUrl(agent.photoUrl);
      const initials = escapeHtml(getInitials(agent.fullName));
      const services = Array.isArray(agent.services)
        ? agent.services
        : String(agent.services || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);

      return `
        <article class="ep-admin-agent-card">
          <div class="ep-admin-card-top">
            <div class="ep-admin-card-identity">
              <div class="ep-admin-agent-avatar">
                ${
                  hasPhoto
                    ? `<img src="${escapeHtml(agent.photoUrl)}" alt="${escapeHtml(agent.fullName || "Ajan")}" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline';"><span style="display:none;">${initials}</span>`
                    : `<span>${initials}</span>`
                }
              </div>
              <div>
                <h3>${escapeHtml(agent.fullName || "San Non")}</h3>
                <div class="ep-admin-card-sub">
                  <i class="fas fa-location-dot"></i>
                  ${escapeHtml(agent.zone || "")}${agent.city ? ` • ${escapeHtml(agent.city)}` : ""}${agent.address ? ` — ${escapeHtml(agent.address)}` : ""}
                </div>
              </div>
            </div>

            <div class="ep-admin-badges">
              <span class="ep-pill ${isAvailable ? "is-online" : "is-offline"}">
                ${isAvailable ? "Disponib" : "Fèmen"}
              </span>
              <span class="ep-pill ${isActive ? "is-online" : "is-inactive"}">
                ${isActive ? "Aktif" : "Dezaktive"}
              </span>
            </div>
          </div>

          <div class="ep-admin-card-meta">
            <span><i class="fas fa-phone"></i> ${escapeHtml(agent.phone || "--")}</span>
            ${agent.whatsapp ? `<span><i class="fab fa-whatsapp"></i> ${escapeHtml(agent.whatsapp)}</span>` : ""}
            <span><i class="fas fa-clock"></i> ${escapeHtml(agent.hours || "8h00 AM – 8h00 PM")}</span>
          </div>

          <div class="ep-admin-card-services">
            ${
              services.length
                ? services.map((srv) => `<span class="ep-admin-tag">${escapeHtml(srv)}</span>`).join("")
                : `<span class="ep-admin-tag">Sèvis jeneral</span>`
            }
          </div>

          <div class="ep-admin-card-actions">
            <button type="button" class="ep-mini-btn" data-action="edit" data-id="${escapeHtml(agent.id)}">
              <i class="fas fa-pen"></i> Modifye
            </button>
            <button type="button" class="ep-mini-btn" data-action="toggle-avail" data-id="${escapeHtml(agent.id)}">
              <i class="fas fa-power-off"></i> ${isAvailable ? "Mete Fèmen" : "Mete Disponib"}
            </button>
            <button type="button" class="ep-mini-btn" data-action="toggle-active" data-id="${escapeHtml(agent.id)}">
              <i class="fas fa-eye${isActive ? "-slash" : ""}"></i> ${isActive ? "Dezaktive" : "Aktive"}
            </button>
            <button type="button" class="ep-mini-btn is-danger" data-action="delete" data-id="${escapeHtml(agent.id)}">
              <i class="fas fa-trash"></i> Efase
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function handleSaveAgent(e) {
  if (e && typeof e.preventDefault === "function") {
    e.preventDefault();
  }
  if (e && typeof e.stopPropagation === "function") {
    e.stopPropagation();
  }

  if (isSaving) return false;

  const submitBtn = document.getElementById("ep-submit-agent-btn");
  const editId = document.getElementById("agent-edit-id")?.value.trim() || "";
  const fullName = document.getElementById("agent-fullname")?.value.trim() || "";
  const photoUrl = document.getElementById("agent-photo-url")?.value.trim() || "";
  const phone = document.getElementById("agent-phone")?.value.trim() || "";
  const whatsapp = document.getElementById("agent-whatsapp")?.value.trim() || phone;
  const zone = document.getElementById("agent-zone")?.value.trim() || "";
  const city = document.getElementById("agent-city")?.value.trim() || "";
  const address = document.getElementById("agent-address")?.value.trim() || "";
  const hours = document.getElementById("agent-hours")?.value.trim() || "8h00 AM – 8h00 PM";
  const available = Boolean(document.getElementById("agent-available")?.checked);
  const active = Boolean(document.getElementById("agent-active")?.checked);
  const services = getSelectedServices();

  if (!fullName || !phone || !zone) {
    showToast("Tanpri ranpli Non konplè, Nimewo telefòn ak Zòn nan.", "error");
    return false;
  }

  if (photoUrl && !isValidHttpUrl(photoUrl)) {
    showToast("Lyen foto a dwe kòmanse ak https:// oswa http://.", "error");
    return false;
  }

  const payload = {
    fullName,
    photoUrl,
    phone,
    whatsapp,
    zone,
    city,
    address,
    hours,
    services: services.length ? services : ["Minit Digicel", "Minit Natcom", "Plan Entènèt"],
    available,
    active,
    updatedAt: Date.now()
  };

  isSaving = true;
  if (submitBtn) submitBtn.disabled = true;

  try {
    const db = resolveAdminRtdb();
    attachDatabaseListener(db);

    if (editId) {
      await update(ref(db, `${AGENTS_PATH}/${editId}`), payload);
      showToast(`Ajan "${fullName}" modifye avèk siksè!`);
    } else {
      const newRef = push(ref(db, AGENTS_PATH));
      await set(newRef, {
        ...payload,
        createdAt: Date.now()
      });
      showToast(`Ajan "${fullName}" anrejistre nan Firebase avèk siksè!`);
    }
    resetAgentForm();
  } catch (err) {
    console.error("[Admin Field Agents] Save error:", err);
    const detail = err?.code || err?.message || "Verifye pèmisyon Firebase (rules) ou yo.";
    showToast(`Erè anrejistreman: ${detail}`, "error");
  } finally {
    isSaving = false;
    if (submitBtn) submitBtn.disabled = false;
  }

  return false;
}

async function handleCardAction(btn) {
  const action = btn.dataset.action;
  const agentId = btn.dataset.id;
  if (!agentId) return;

  const agent = agentsCache.find((item) => item.id === agentId);
  if (!agent) return;

  if (action === "edit") {
    populateFormForEdit(agentId);
    return;
  }

  try {
    const db = resolveAdminRtdb();
    attachDatabaseListener(db);

    if (action === "toggle-avail") {
      const nextAvail = agent.available === false;
      await update(ref(db, `${AGENTS_PATH}/${agentId}`), {
        available: nextAvail,
        updatedAt: Date.now()
      });
      showToast(`${agent.fullName} kounye a ${nextAvail ? "Disponib" : "Fèmen"}.`);
    } else if (action === "toggle-active") {
      const nextActive = agent.active === false;
      await update(ref(db, `${AGENTS_PATH}/${agentId}`), {
        active: nextActive,
        updatedAt: Date.now()
      });
      showToast(`${agent.fullName} kounye a ${nextActive ? "Aktif" : "Dezaktive"}.`);
    } else if (action === "delete") {
      const ok = window.confirm(`Èske w sèten ou vle efase ajan "${agent.fullName}" nèt nan Firebase?`);
      if (!ok) return;
      await remove(ref(db, `${AGENTS_PATH}/${agentId}`));
      if (document.getElementById("agent-edit-id")?.value === agentId) {
        resetAgentForm();
      }
      showToast(`Ajan "${agent.fullName}" efase nèt.`);
    }
  } catch (err) {
    console.error("[Admin Field Agents] Action error:", err);
    const detail = err?.code || err?.message || "Verifye pèmisyon Firebase ou.";
    showToast(`Operasyon echwe: ${detail}`, "error");
  }
}

function attachDatabaseListener(db) {
  if (!db || boundDbInstance === db) return;
  boundDbInstance = db;

  if (typeof dbListenerUnsub === "function") {
    dbListenerUnsub();
    dbListenerUnsub = null;
  }

  dbListenerUnsub = onValue(
    ref(db, AGENTS_PATH),
    (snapshot) => {
      const val = snapshot.exists() ? snapshot.val() || {} : {};
      agentsCache = Object.entries(val)
        .map(([id, data]) => ({ id, ...(data || {}) }))
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

      updateStats(agentsCache);
      renderAdminAgents();
    },
    (error) => {
      console.error("[Admin Field Agents] Read error:", error);
      const listEl = document.getElementById("ep-admin-agents-list");
      if (listEl) {
        listEl.innerHTML = `<div class="ep-admin-empty">Pa ka li ajan teren yo nan Firebase (${escapeHtml(error?.code || "permission/network")}).</div>`;
      }
    }
  );
}

// Event delegation sou document pou bouton anrejistreman toujou mache menm si DOM la chanje
document.addEventListener("click", (e) => {
  const submitBtn = e.target.closest("#ep-submit-agent-btn");
  if (submitBtn) {
    e.preventDefault();
    handleSaveAgent(e);
    return;
  }

  const cancelBtn = e.target.closest("#ep-cancel-edit-btn");
  if (cancelBtn) {
    e.preventDefault();
    resetAgentForm();
    return;
  }

  const resetTopBtn = e.target.closest("#ep-admin-reset-top");
  if (resetTopBtn) {
    e.preventDefault();
    resetAgentForm();
    document.getElementById("agent-fullname")?.focus();
    return;
  }

  const cardActionBtn = e.target.closest("#ep-admin-agents-list [data-action]");
  if (cardActionBtn) {
    e.preventDefault();
    handleCardAction(cardActionBtn);
  }
});

document.addEventListener("submit", (e) => {
  if (e.target && e.target.id === "ep-agent-form") {
    e.preventDefault();
    handleSaveAgent(e);
  }
});

document.addEventListener("input", (e) => {
  if (!e.target) return;

  if (e.target.id === "agent-photo-url") {
    updatePhotoPreview(e.target.value);
    return;
  }

  if (e.target.id === "ep-admin-search-input") {
    searchFilter = e.target.value || "";
    renderAdminAgents();
  }
});

document.addEventListener("change", (e) => {
  if (e.target && e.target.id === "ep-admin-status-filter") {
    statusFilter = e.target.value || "all";
    renderAdminAgents();
  }
});

attachDatabaseListener(resolveAdminRtdb());
setTimeout(() => attachDatabaseListener(resolveAdminRtdb()), 1200);
