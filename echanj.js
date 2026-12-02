import { getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  getDatabase,
  ref,
  onValue,
  update,
  remove,
  runTransaction,
  get
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const app = getApp();
const auth = getAuth(app);
const rtdb = getDatabase(app);

let allMinuteTransactions = [];
let currentFilter = "pending"; // "all" | "pending" | "approved" | "rejected"
let currentSearch = "";
let processingTxId = null;

function formatHtg(val) {
  const num = Number(val) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} HTG`;
}

function formatDate(isoOrTs) {
  if (!isoOrTs) return "--";
  const d = new Date(isoOrTs);
  if (Number.isNaN(d.getTime())) return String(isoOrTs);
  return `${d.toLocaleDateString("fr-FR")} ${d.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

function getStatusLabel(status) {
  const s = String(status || "pending").toLowerCase();
  if (s === "approved" || s === "valide") return { text: "Apwouve", cls: "status-approved" };
  if (s === "rejected" || s === "rejete") return { text: "Rejte", cls: "status-rejected" };
  return { text: "An atant", cls: "status-pending" };
}

function getFilteredTransactions() {
  return allMinuteTransactions.filter((tx) => {
    const st = String(tx.status || "pending").toLowerCase();
    const matchesStatus =
      currentFilter === "all" ||
      (currentFilter === "approved" && (st === "approved" || st === "valide")) ||
      (currentFilter === "rejected" && (st === "rejected" || st === "rejete")) ||
      (currentFilter === "pending" && st !== "approved" && st !== "valide" && st !== "rejected" && st !== "rejete");

    if (!matchesStatus) return false;

    if (!currentSearch) return true;
    const hay = [
      tx.id,
      tx.uid,
      tx.rezo,
      tx.userPhone,
      tx.ussdSent,
      tx.amount
    ]
      .join(" ")
      .toLowerCase();

    return hay.includes(currentSearch.toLowerCase());
  });
}

function updateStatsUI() {
  const pendingCount = allMinuteTransactions.filter(
    (t) => !["approved", "valide", "rejected", "rejete"].includes(String(t.status || "pending").toLowerCase())
  ).length;

  const approvedCount = allMinuteTransactions.filter((t) =>
    ["approved", "valide"].includes(String(t.status || "").toLowerCase())
  ).length;

  const pendingVolume = allMinuteTransactions
    .filter((t) => !["approved", "valide", "rejected", "rejete"].includes(String(t.status || "pending").toLowerCase()))
    .reduce((sum, t) => sum + (Number(t.netAmount) || 0), 0);

  const elPending = document.getElementById("admin-minit-count-pending");
  const elApproved = document.getElementById("admin-minit-count-approved");
  const elVolume = document.getElementById("admin-minit-pending-net");

  if (elPending) elPending.textContent = String(pendingCount);
  if (elApproved) elApproved.textContent = String(approvedCount);
  if (elVolume) elVolume.textContent = formatHtg(pendingVolume);
}

function renderMinuteTransactions() {
  const listEl = document.getElementById("admin-echanj-minit-list");
  if (!listEl) return;

  updateStatsUI();
  const items = getFilteredTransactions();

  if (items.length === 0) {
    listEl.innerHTML = `<div class="admin-empty-state">Pa gen okenn demann echanj minit pou filtè sa a.</div>`;
    return;
  }

  listEl.innerHTML = items
    .map((tx) => {
      const stInfo = getStatusLabel(tx.status);
      const isPending = stInfo.cls === "status-pending";
      const busy = processingTxId === tx.id;
      const rezoLabel = String(tx.rezo || "").toUpperCase() || "--";

      return `
        <div class="admin-tx-card ${stInfo.cls}" data-tx-id="${tx.id}">
          <div class="admin-tx-top">
            <div>
              <strong>${rezoLabel}</strong> • <span>${formatDate(tx.createdAt)}</span>
              <div class="admin-tx-id">ID: ${tx.id}</div>
            </div>
            <span class="admin-tx-badge ${stInfo.cls}">${stInfo.text}</span>
          </div>

          <div class="admin-tx-body">
            <div><span>Minit voye:</span> <strong>${formatHtg(tx.amount)}</strong></div>
            <div><span>Frè (${Number(tx.feePercent) || 0}%):</span> <strong>-${formatHtg(tx.feeAmount)}</strong></div>
            <div><span>Nèt pou resevwa:</span> <strong class="highlight-green">${formatHtg(tx.netAmount)}</strong></div>
            <div><span>Nimewo sistèm:</span> <strong>${tx.userPhone || "--"}</strong></div>
            <div><span>Kòd USSD:</span> <code>${tx.ussdSent || "--"}</code></div>
            <div><span>Itilizatè UID:</span> <code>${tx.uid || "--"}</code></div>
            ${tx.rejectReason ? `<div class="reject-note"><span>Rezon:</span> <strong>${tx.rejectReason}</strong></div>` : ""}
          </div>

          <div class="admin-tx-actions">
            ${
              isPending
                ? `
                  <button type="button" class="btn-approve-minit" data-action="approve" data-id="${tx.id}" ${busy ? "disabled" : ""}>
                    ${busy ? "N ap trete..." : "Apwouve & Kredite"}
                  </button>
                  <button type="button" class="btn-reject-minit" data-action="reject" data-id="${tx.id}" ${busy ? "disabled" : ""}>
                    Rejte
                  </button>
                `
                : ""
            }
            <button type="button" class="btn-delete-minit" data-action="delete" data-id="${tx.id}" ${busy ? "disabled" : ""}>
              Efase
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function approveMinuteTransaction(txId) {
  const tx = allMinuteTransactions.find((item) => item.id === txId);
  if (!tx || !tx.uid) {
    alert("Tranzaksyon an pa gen UID itilizatè ki valab.");
    return;
  }

  const netToCredit = Math.round((Number(tx.netAmount) || 0) * 100) / 100;
  if (netToCredit <= 0) {
    alert("Montan nèt la pa valab.");
    return;
  }

  processingTxId = txId;
  renderMinuteTransactions();

  try {
    const txRef = ref(rtdb, `transactions/${txId}`);
    let alreadyProcessed = false;

    await runTransaction(txRef, (currentTx) => {
      if (!currentTx) return currentTx;
      const st = String(currentTx.status || "pending").toLowerCase();
      if (st === "approved" || st === "valide") {
        alreadyProcessed = true;
        return currentTx;
      }
      return {
        ...currentTx,
        status: "approved",
        approvedAt: new Date().toISOString(),
        approvedBy: auth.currentUser?.uid || "admin"
      };
    });

    if (alreadyProcessed) {
      alert("Tranzaksyon sa a te deja apwouve.");
      return;
    }

    const userBalanceRef = ref(rtdb, `users/${tx.uid}/balance`);
    await runTransaction(userBalanceRef, (currentBal) => {
      const prev = Number(currentBal) || 0;
      return Math.round((prev + netToCredit) * 100) / 100;
    });

    // Opsyonèl: bonis parenaj si fiyèl la gen referans epi poko fè premye tranzaksyon apwouve
    const userSnap = await get(ref(rtdb, `users/${tx.uid}`));
    if (userSnap.exists()) {
      const uData = userSnap.val() || {};
      const bonusPct = Number(window.__SITE_CONTROL__?.referralBonusPercent ?? 0);
      if (
        uData.referredBy &&
        uData.firstApprovedTxDone !== true &&
        uData.referralBonusClaimed !== true &&
        bonusPct > 0
      ) {
        const bonusAmt = Math.round(((netToCredit * bonusPct) / 100) * 100) / 100;
        if (bonusAmt > 0) {
          await runTransaction(ref(rtdb, `users/${uData.referredBy}/referralBonusBalance`), (curBonus) => {
            return Math.round(((Number(curBonus) || 0) + bonusAmt) * 100) / 100;
          });
          await update(ref(rtdb, `users/${tx.uid}`), {
            firstApprovedTxDone: true,
            referralBonusClaimed: true
          });
        }
      }
    }

    alert(`Demann ${txId} apwouve epi ${formatHtg(netToCredit)} kredite sou balans itilizatè a.`);
  } catch (err) {
    console.error("Erè pandan apwobasyon echanj minit:", err);
    alert("Erè pandan apwobasyon an: " + err.message);
  } finally {
    processingTxId = null;
    renderMinuteTransactions();
  }
}

async function rejectMinuteTransaction(txId) {
  const reason = prompt("Antre rezon rejè demann lan (opsyonèl):", "Minit la poko resevwa sou nimewo sistèm lan.");
  if (reason === null) return;

  processingTxId = txId;
  renderMinuteTransactions();

  try {
    await update(ref(rtdb, `transactions/${txId}`), {
      status: "rejected",
      rejectReason: reason.trim() || "Rejte pa administratè a",
      rejectedAt: new Date().toISOString(),
      rejectedBy: auth.currentUser?.uid || "admin"
    });
  } catch (err) {
    console.error("Erè pandan rejè demann lan:", err);
    alert("Pa t kapab rejte demann lan: " + err.message);
  } finally {
    processingTxId = null;
    renderMinuteTransactions();
  }
}

async function deleteMinuteTransaction(txId) {
  if (!confirm(`Èske w sèten ou vle efase tranzaksyon ${txId} nèt?`)) return;

  processingTxId = txId;
  renderMinuteTransactions();

  try {
    await remove(ref(rtdb, `transactions/${txId}`));
  } catch (err) {
    console.error("Erè pandan sipresyon tranzaksyon an:", err);
    alert("Pa t kapab efase tranzaksyon an: " + err.message);
  } finally {
    processingTxId = null;
    renderMinuteTransactions();
  }
}

function listenToMinuteTransactions() {
  const txRootRef = ref(rtdb, "transactions");
  onValue(txRootRef, (snapshot) => {
    const list = [];
    if (snapshot.exists()) {
      snapshot.forEach((child) => {
        const val = child.val() || {};
        if (val.type === "echanj_minit") {
          list.push({
            id: child.key,
            ...val
          });
        }
      });
    }

    // Mete "pending" anwo, epi pi resan yo anwo nan chak gwoup
    list.sort((a, b) => {
      const aPend = !["approved", "valide", "rejected", "rejete"].includes(String(a.status || "pending").toLowerCase());
      const bPend = !["approved", "valide", "rejected", "rejete"].includes(String(b.status || "pending").toLowerCase());
      if (aPend !== bPend) return aPend ? -1 : 1;
      return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
    });

    allMinuteTransactions = list;
    renderMinuteTransactions();
  });
}

function initAdminMinuteExchange() {
  document.querySelectorAll("[data-minit-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.dataset.minitFilter || "all";
      document.querySelectorAll("[data-minit-filter]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderMinuteTransactions();
    });
  });

  const searchInput = document.getElementById("admin-minit-search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      currentSearch = e.target.value.trim();
      renderMinuteTransactions();
    });
  }

  const listEl = document.getElementById("admin-echanj-minit-list");
  if (listEl) {
    listEl.addEventListener("click", async (e) => {
      const actionBtn = e.target.closest("button[data-action][data-id]");
      if (!actionBtn) return;

      const action = actionBtn.dataset.action;
      const txId = actionBtn.dataset.id;
      if (!txId || processingTxId) return;

      if (action === "approve") await approveMinuteTransaction(txId);
      if (action === "reject") await rejectMinuteTransaction(txId);
      if (action === "delete") await deleteMinuteTransaction(txId);
    });
  }

  listenToMinuteTransactions();
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    initAdminMinuteExchange();
  }
});
