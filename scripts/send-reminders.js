// send-reminders.js — Scheduled push notification sender (Node ESM, Admin SDK).
//
// Usage:
//   node scripts/send-reminders.js [--dry-run]
//
// Env:
//   FIREBASE_SERVICE_ACCOUNT  JSON string of the service account key (in GitHub Actions)
//   or GOOGLE_APPLICATION_CREDENTIALS / serviceAccountKey.json locally.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import admin from "firebase-admin";
import { computeStatus, evaluateTrip, rankTrips } from "../public/js/status-engine.js";
import { computeDueSlots, toIstParts, isReminderDue, formatNotificationMessage } from "./reminders-lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes("--dry-run");

function initAdmin() {
  if (admin.apps.length) return;
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (rawJson) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(rawJson)) });
    return;
  }
  const localKey = path.resolve(__dirname, "..", "serviceAccountKey.json");
  if (fs.existsSync(localKey)) {
    const key = JSON.parse(fs.readFileSync(localKey, "utf8"));
    admin.initializeApp({ credential: admin.credential.cert(key) });
    return;
  }
  admin.initializeApp({ credential: admin.credential.applicationDefault() });
}

async function cleanupStaleTokens(db, nowMs) {
  const cutoff = admin.firestore.Timestamp.fromMillis(nowMs - 60 * 24 * 60 * 60 * 1000);
  const snap = await db.collection("subscriptions").where("updated_at", "<", cutoff).get();
  if (snap.empty) return 0;
  let deleted = 0;
  for (const doc of snap.docs) {
    if (DRY_RUN) {
      console.log(`[dry-run] Would delete stale subscription ${doc.id}`);
    } else {
      await doc.ref.delete();
    }
    deleted++;
  }
  return deleted;
}

async function main() {
  initAdmin();
  const db = admin.firestore();
  const now = new Date();
  const nowMs = now.getTime();
  const ist = toIstParts(now);

  const slots = computeDueSlots(now);
  console.log(`CafeQ sender (${DRY_RUN ? "DRY RUN" : "LIVE"}) · IST ${ist.dateStr} · slots: ${slots.join(", ") || "none"}`);

  if (slots.length === 0) return;

  // Query due subscriptions across all due slots
  const dueSubs = new Map();
  for (const slot of slots) {
    const snap = await db
      .collection("subscriptions")
      .where("paused", "==", false)
      .where("slots", "array-contains", slot)
      .get();
    for (const doc of snap.docs) {
      dueSubs.set(doc.id, { ref: doc.ref, data: doc.data(), matchedSlot: slot });
    }
  }

  if (dueSubs.size === 0) {
    console.log("No due subscriptions.");
    if (ist.weekday === 7) await cleanupStaleTokens(db, nowMs);
    return;
  }

  // Load cafes & recent reports (last 15 min) once
  const cafesSnap = await db.collection("cafes").get();
  const cafes = cafesSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((c) => c.active !== false);

  const since = admin.firestore.Timestamp.fromMillis(nowMs - 15 * 60 * 1000);
  const reportsSnap = await db.collection("reports").where("created_at", ">=", since).get();
  const reports = reportsSnap.docs.map((d) => d.data());

  const statusesByCafe = new Map();
  for (const cafe of cafes) {
    const cafeReports = reports.filter((r) => r.cafe_id === cafe.id);
    statusesByCafe.set(cafe.id, computeStatus(cafeReports, nowMs, cafe));
  }

  for (const [uid, entry] of dueSubs) {
    const sub = entry.data;
    const reminders = Array.isArray(sub.reminders) ? [...sub.reminders] : [];
    let updated = false;

    for (let i = 0; i < reminders.length; i++) {
      const rem = reminders[i];
      if (!isReminderDue(rem, entry.matchedSlot, ist.dateStr)) continue;

      const availableMin = Number(rem.lead_min || 10) + 15;
      const trips = cafes.map((cafe) => {
        const st = statusesByCafe.get(cafe.id);
        const result = evaluateTrip({
          availableMin,
          walkMin: cafe.walk_min ?? 3,
          status: st.level,
          waitMin: st.waitMin,
        });
        return {
          cafe,
          status: st,
          result,
          verdict: result.verdict === "go" ? "Go" : result.verdict === "risky" ? "Risky" : "Skip",
        };
      });
      const { ranked } = rankTrips(trips);
      const { title, body } = formatNotificationMessage(ranked, rem.lead_min || 10);

      if (DRY_RUN) {
        console.log(`[dry-run] -> ${uid} (${rem.at}): "${title}" | "${body}"`);
        continue;
      }

      try {
        await admin.messaging().send({
          token: sub.token,
          notification: { title, body },
          webpush: { fcmOptions: { link: "/" } },
        });
        reminders[i] = { ...rem, last_sent: ist.dateStr };
        updated = true;
      } catch (err) {
        if (err?.code === "messaging/registration-token-not-registered") {
          console.log(`Deleting unregistered token for ${uid}`);
          await entry.ref.delete();
          updated = false;
          break;
        }
        console.error(`Failed to send to ${uid}:`, err.message);
      }
    }

    if (updated && !DRY_RUN) {
      await entry.ref.update({ reminders });
    }
  }

  // Weekly token cleanup on Sundays
  if (ist.weekday === 7) {
    const cleaned = await cleanupStaleTokens(db, nowMs);
    if (cleaned) console.log(`Cleaned ${cleaned} stale subscription(s).`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
