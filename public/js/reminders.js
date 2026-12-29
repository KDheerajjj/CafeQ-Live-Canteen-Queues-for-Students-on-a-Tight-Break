// reminders.js — Push notification subscription & reminder management UI.

import {
  FIREBASE_SDK_VERSION,
  FCM_VAPID_PUBLIC_KEY,
  REMINDER_LIMITS,
} from "./config.js";
import { getFirebase, ensureAnonUser } from "./firebase-init.js";

const CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
const DAY_NAMES = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri" };

const els = {
  iosHint: document.getElementById("ios-hint"),
  unsupportedHint: document.getElementById("unsupported-hint"),
  notice: document.getElementById("notice"),
  enablePanel: document.getElementById("enable-panel"),
  enableBtn: document.getElementById("enable-btn"),
  permStatus: document.getElementById("perm-status"),
  controlsPanel: document.getElementById("controls-panel"),
  pauseAll: document.getElementById("pause-all"),
  optOutBtn: document.getElementById("opt-out-btn"),
  formPanel: document.getElementById("form-panel"),
  formTitle: document.getElementById("form-title"),
  form: document.getElementById("reminder-form"),
  editId: document.getElementById("edit-id"),
  classEnd: document.getElementById("class-end"),
  leadMin: document.getElementById("lead-min"),
  leadVal: document.getElementById("lead-val"),
  computedAt: document.getElementById("computed-at"),
  saveBtn: document.getElementById("save-btn"),
  cancelEditBtn: document.getElementById("cancel-edit-btn"),
  listPanel: document.getElementById("list-panel"),
  remCount: document.getElementById("rem-count"),
  remList: document.getElementById("reminder-list"),
};

let state = {
  uid: null,
  token: null,
  paused: false,
  reminders: [],
};

function showNotice(msg, isError = false) {
  els.notice.innerHTML = "";
  if (!msg) return;
  const div = document.createElement("div");
  div.className = isError ? "warn-banner" : "panel";
  div.textContent = msg;
  els.notice.appendChild(div);
}

function isIosNonStandalone() {
  const ua = navigator.userAgent || "";
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  return isIos && !standalone;
}

function isPushSupported() {
  return "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
}

function computeReminderAt(classEnd, leadMin) {
  const [hh, mm] = String(classEnd || "12:30").split(":").map(Number);
  const total = ((hh * 60 + mm - Number(leadMin)) % 1440 + 1440) % 1440;
  const rh = String(Math.floor(total / 60)).padStart(2, "0");
  const rm = String(total % 60).padStart(2, "0");
  return `${rh}:${rm}`;
}

function slotForTime(at) {
  const [hh, mm] = String(at || "00:00").split(":").map(Number);
  const bucketMin = Math.floor(mm / 5) * 5;
  return `${String(hh).padStart(2, "0")}:${String(bucketMin).padStart(2, "0")}`;
}

function computeSlots(reminders) {
  const set = new Set();
  for (const r of reminders) {
    if (r.paused) continue;
    const bucket = slotForTime(r.at);
    for (const d of r.days || []) {
      set.add(`${d}-${bucket}`);
    }
  }
  return Array.from(set).sort();
}

function updateComputedPreview() {
  const lead = Number(els.leadMin.value);
  els.leadVal.textContent = String(lead);
  const at = computeReminderAt(els.classEnd.value, lead);
  els.computedAt.innerHTML = `Reminder fires at <strong>${at}</strong>.`;
}

async function getFcmToken(swReg) {
  if (!FCM_VAPID_PUBLIC_KEY || FCM_VAPID_PUBLIC_KEY.includes("REPLACE_WITH")) {
    throw new Error("Push notifications are not configured yet (missing FCM_VAPID_PUBLIC_KEY in config.js).");
  }
  const { app } = await getFirebase();
  const msgMod = await import(`${CDN}/firebase-messaging.js`);
  const messaging = msgMod.getMessaging(app);
  msgMod.onMessage(messaging, (payload) => {
    const title = payload?.notification?.title || "CafeQ — break reminder";
    const body = payload?.notification?.body || "";
    showNotice(`${title}: ${body}`);
    if (Notification.permission === "granted" && swReg?.showNotification) {
      swReg.showNotification(title, { body, icon: "./icons/icon-192.png" });
    }
  });
  return msgMod.getToken(messaging, {
    vapidKey: FCM_VAPID_PUBLIC_KEY,
    serviceWorkerRegistration: swReg,
  });
}

async function saveSubscription() {
  const { db, fs } = await getFirebase();
  const ref = fs.doc(db, "subscriptions", state.uid);
  const slots = computeSlots(state.reminders);
  const payload = {
    token: state.token,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
    paused: Boolean(state.paused),
    start_point: null,
    reminders: state.reminders,
    slots,
    updated_at: fs.serverTimestamp(),
  };
  const snap = await fs.getDoc(ref);
  if (!snap.exists()) {
    payload.created_at = fs.serverTimestamp();
  } else if (snap.data()?.created_at) {
    payload.created_at = snap.data().created_at;
  } else {
    payload.created_at = fs.serverTimestamp();
  }
  await fs.setDoc(ref, payload, { merge: false });
}

function renderList() {
  els.remCount.textContent = String(state.reminders.length);
  els.remList.innerHTML = "";
  if (state.reminders.length === 0) {
    const li = document.createElement("li");
    li.className = "hint";
    li.textContent = "No reminders yet. Add one above.";
    els.remList.appendChild(li);
    return;
  }

  for (const r of state.reminders) {
    const li = document.createElement("li");
    li.className = "panel";
    li.style.margin = "0";

    const daysLabel = (r.days || []).map((d) => DAY_NAMES[d] || d).join(", ");
    const info = document.createElement("div");
    info.innerHTML = `<strong>${r.at}</strong> (${r.lead_min} min before ${r.class_end}) · ${daysLabel}${r.paused ? " · <em>Paused</em>" : ""}`;

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:0.4rem;flex-wrap:wrap;margin-top:0.5rem";

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "chip";
    pauseBtn.textContent = r.paused ? "Resume" : "Pause";
    pauseBtn.addEventListener("click", async () => {
      r.paused = !r.paused;
      await saveSubscription();
      renderList();
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "chip";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => {
      els.editId.value = r.id;
      els.classEnd.value = r.class_end;
      els.leadMin.value = String(r.lead_min);
      els.form.querySelectorAll('input[name="day"]').forEach((cb) => {
        cb.checked = (r.days || []).includes(Number(cb.value));
      });
      els.formTitle.textContent = "Edit reminder";
      els.cancelEditBtn.hidden = false;
      updateComputedPreview();
      els.classEnd.focus();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "chip";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      state.reminders = state.reminders.filter((x) => x.id !== r.id);
      await saveSubscription();
      renderList();
    });

    actions.append(pauseBtn, editBtn, delBtn);
    li.append(info, actions);
    els.remList.appendChild(li);
  }
}

function showSubscribedUI() {
  els.enablePanel.hidden = true;
  els.controlsPanel.hidden = false;
  els.formPanel.hidden = false;
  els.listPanel.hidden = false;
  els.pauseAll.checked = state.paused;
  renderList();
}

async function enableNotifications() {
  showNotice("");
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      els.permStatus.textContent = "Permission was not granted. Enable notifications in browser settings to use reminders.";
      return;
    }
    const swReg = await navigator.serviceWorker.register("./service-worker.js");
    state.token = await getFcmToken(swReg);
    state.uid = await ensureAnonUser();
    await saveSubscription();
    showSubscribedUI();
    showNotice("Notifications enabled. Add your first break reminder below.");
  } catch (err) {
    showNotice(err.message || "Could not enable notifications.", true);
  }
}

async function init() {
  if (isIosNonStandalone()) {
    els.iosHint.hidden = false;
  }
  if (!isPushSupported()) {
    els.unsupportedHint.hidden = false;
    els.enableBtn.disabled = true;
    return;
  }

  els.classEnd.addEventListener("input", updateComputedPreview);
  els.leadMin.addEventListener("input", updateComputedPreview);
  updateComputedPreview();

  els.enableBtn.addEventListener("click", enableNotifications);

  els.pauseAll.addEventListener("change", async () => {
    state.paused = els.pauseAll.checked;
    await saveSubscription();
  });

  els.optOutBtn.addEventListener("click", async () => {
    try {
      const { db, fs } = await getFirebase();
      if (state.uid) {
        await fs.deleteDoc(fs.doc(db, "subscriptions", state.uid));
      }
      state.reminders = [];
      state.token = null;
      els.controlsPanel.hidden = true;
      els.formPanel.hidden = true;
      els.listPanel.hidden = true;
      els.enablePanel.hidden = false;
      showNotice("Reminders turned off and your device token was deleted.");
    } catch (err) {
      showNotice(err.message || "Failed to delete subscription.", true);
    }
  });

  els.cancelEditBtn.addEventListener("click", () => {
    els.editId.value = "";
    els.formTitle.textContent = "Add a reminder";
    els.cancelEditBtn.hidden = true;
    els.form.reset();
    updateComputedPreview();
  });

  els.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    showNotice("");
    const days = Array.from(els.form.querySelectorAll('input[name="day"]:checked')).map((cb) => Number(cb.value));
    if (days.length === 0) {
      showNotice("Select at least one weekday.", true);
      return;
    }
    const editId = els.editId.value;
    if (!editId && state.reminders.length >= REMINDER_LIMITS.maxReminders) {
      showNotice(`Maximum ${REMINDER_LIMITS.maxReminders} reminders allowed.`, true);
      return;
    }

    const classEnd = els.classEnd.value;
    const leadMin = Math.min(REMINDER_LIMITS.maxLeadMin, Math.max(REMINDER_LIMITS.minLeadMin, Number(els.leadMin.value)));
    const at = computeReminderAt(classEnd, leadMin);

    if (editId) {
      const idx = state.reminders.findIndex((r) => r.id === editId);
      if (idx >= 0) {
        state.reminders[idx] = { ...state.reminders[idx], at, days, class_end: classEnd, lead_min: leadMin };
      }
      els.editId.value = "";
      els.formTitle.textContent = "Add a reminder";
      els.cancelEditBtn.hidden = true;
    } else {
      state.reminders.push({
        id: crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : String(Date.now()),
        at,
        days,
        class_end: classEnd,
        lead_min: leadMin,
        paused: false,
        last_sent: null,
      });
    }

    await saveSubscription();
    renderList();
    showNotice("Reminder saved.");
  });

  // If already granted, silently load existing subscription & refresh token.
  if (Notification.permission === "granted") {
    try {
      const swReg = await navigator.serviceWorker.register("./service-worker.js");
      state.uid = await ensureAnonUser();
      const { db, fs } = await getFirebase();
      const snap = await fs.getDoc(fs.doc(db, "subscriptions", state.uid));
      if (snap.exists()) {
        const data = snap.data();
        state.paused = Boolean(data.paused);
        state.reminders = Array.isArray(data.reminders) ? data.reminders : [];
        state.token = await getFcmToken(swReg);
        const expectedSlots = computeSlots(state.reminders);
        const slotsChanged = JSON.stringify(expectedSlots) !== JSON.stringify(data.slots || []);
        if ((state.token && state.token !== data.token) || slotsChanged) {
          await saveSubscription();
        }
        showSubscribedUI();
      }
    } catch {
      // Fall back to showing the explicit enable button.
    }
  }
}

init();
