import { update } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const SITE_CONTROL_PATH = "settings/siteControl";

function initSiteControl() {
  const form = document.getElementById("site-control-form");
  const statusEl = document.getElementById("site-control-status");
  if (!form) return;

  const fields = {
    rateBuy: document.getElementById("ctrl-rate-buy"),
    rateSell: document.getElementById("ctrl-rate-sell"),
    systemFee: document.getElementById("ctrl-system-fee"),
    referralBonus: document.getElementById("ctrl-referral-bonus"),
    exchangeActive: document.getElementById("ctrl-exchange-active"),
    withdrawActive: document.getElementById("ctrl-withdraw-active"),
    maintenanceMode: document.getElementById("ctrl-maintenance-mode"),
    digicelActive: document.getElementById("ctrl-channel-digicel"),
    natcomActive: document.getElementById("ctrl-channel-natcom"),
    usdtActive: document.getElementById("ctrl-channel-usdt"),
    trxActive: document.getElementById("ctrl-channel-trx"),
    announcement: document.getElementById("ctrl-site-announcement")
  };

  async function loadSiteControl() {
    try {
      const snap = await get(ref(rtdb, SITE_CONTROL_PATH));
      const data = snap.exists() ? snap.val() || {} : {};

      if (fields.rateBuy) fields.rateBuy.value = data.rateBuy ?? "";
      if (fields.rateSell) fields.rateSell.value = data.rateSell ?? "";
      if (fields.systemFee) fields.systemFee.value = data.systemFee ?? 16.5;
      if (fields.referralBonus) fields.referralBonus.value = data.referralBonus ?? 3;

      if (fields.exchangeActive) fields.exchangeActive.checked = Boolean(data.exchangeActive ?? true);
      if (fields.withdrawActive) fields.withdrawActive.checked = Boolean(data.withdrawActive ?? true);
      if (fields.maintenanceMode) fields.maintenanceMode.checked = Boolean(data.maintenanceMode ?? false);
      if (fields.digicelActive) fields.digicelActive.checked = Boolean(data.digicelActive ?? true);
      if (fields.natcomActive) fields.natcomActive.checked = Boolean(data.natcomActive ?? true);
      if (fields.usdtActive) fields.usdtActive.checked = Boolean(data.usdtActive ?? true);
      if (fields.trxActive) fields.trxActive.checked = Boolean(data.trxActive ?? true);

      if (fields.announcement) fields.announcement.value = data.announcement ?? "";
    } catch (_) {
      if (statusEl) statusEl.textContent = "Pa kapab li paramèt sit la nan Firebase.";
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeAdminUser || activeAdminUser.uid !== ADMIN_UID || !pinVerified) {
      if (statusEl) statusEl.textContent = "Verifye sesyon admin ak PIN lan anvan.";
      return;
    }

    const payload = {
      rateBuy: Number(fields.rateBuy?.value || 0),
      rateSell: Number(fields.rateSell?.value || 0),
      systemFee: Number(fields.systemFee?.value || 0),
      referralBonus: Number(fields.referralBonus?.value || 3),
      exchangeActive: Boolean(fields.exchangeActive?.checked),
      withdrawActive: Boolean(fields.withdrawActive?.checked),
      maintenanceMode: Boolean(fields.maintenanceMode?.checked),
      digicelActive: Boolean(fields.digicelActive?.checked),
      natcomActive: Boolean(fields.natcomActive?.checked),
      usdtActive: Boolean(fields.usdtActive?.checked),
      trxActive: Boolean(fields.trxActive?.checked),
      announcement: String(fields.announcement?.value || "").trim(),
      updatedAt: Date.now(),
      updatedBy: ADMIN_UID
    };

    try {
      await update(ref(rtdb, SITE_CONTROL_PATH), payload);
      if (statusEl) statusEl.textContent = "Paramèt sit la anrejistre nan Firebase.";
    } catch (_) {
      if (statusEl) statusEl.textContent = "Erè lè w ap sove paramèt sit la.";
    }
  });

  loadSiteControl();
}

initSiteControl();
