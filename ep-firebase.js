import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const EP_DB_URL = "https://echanj-plus-default-rtdb.firebaseio.com";

export function getSharedFirebase() {
  const config = window.__ECHANJ_FIREBASE_CONFIG__ || {};
  const app =
    window.__ECHANJ_FIREBASE_APP__ ||
    (getApps().length ? getApp() : initializeApp(config));

  const auth = window.__ECHANJ_AUTH__ || getAuth(app);

  const dbUrl = String(window.__ECHANJ_RTDB_URL__ || app?.options?.databaseURL || EP_DB_URL)
    .trim()
    .replace(/\/+$/, "");

  const db =
    window.__ECHANJ_RTDB__ ||
    (/^https?:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)$/i.test(dbUrl)
      ? getDatabase(app, dbUrl)
      : getDatabase(app));

  window.__ECHANJ_FIREBASE_APP__ = app;
  window.__ECHANJ_AUTH__ = auth;
  window.__ECHANJ_RTDB__ = db;

  return { app, auth, db };
}
