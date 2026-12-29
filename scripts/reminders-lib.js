// reminders-lib.js — Pure helpers for push notification scheduling & wording.
// Unit-tested without Firestore or FCM.

const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata = UTC+5:30

/**
 * Convert a Date (or epoch ms) into IST calendar parts.
 * Returns { year, month, day, weekday (1=Mon..7=Sun), hour, minute, dateStr: "YYYY-MM-DD" }.
 */
export function toIstParts(date = new Date()) {
  const d = new Date((date instanceof Date ? date.getTime() : Number(date)) + IST_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const jsDay = d.getUTCDay(); // 0=Sun..6=Sat
  const weekday = jsDay === 0 ? 7 : jsDay;
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, weekday, hour, minute, dateStr };
}

/**
 * Compute all 5-minute slots in (lastRun, now], capped at the last 15 minutes.
 * Each slot is "<weekday>-<HH:MM>" in Asia/Kolkata, e.g. "1-12:20".
 * Handles midnight rollover and weekday boundaries cleanly.
 */
export function computeDueSlots(now = new Date(), lastRun = null) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const lookbackAgo = nowMs - 15 * 60 * 1000;
  const startMs = lastRun != null ? Math.max(Number(lastRun), lookbackAgo) : lookbackAgo;

  // Step through 5-minute boundaries in (startMs, nowMs]
  const FIVE_MIN = 5 * 60 * 1000;
  const firstBoundary = Math.floor(startMs / FIVE_MIN) * FIVE_MIN + FIVE_MIN;
  const slots = [];
  const seen = new Set();

  for (let t = firstBoundary; t <= nowMs; t += FIVE_MIN) {
    const p = toIstParts(t);
    const hh = String(p.hour).padStart(2, "0");
    const mm = String(p.minute).padStart(2, "0");
    const slot = `${p.weekday}-${hh}:${mm}`;
    if (!seen.has(slot)) {
      seen.add(slot);
      slots.push(slot);
    }
  }
  return slots;
}

/**
 * Return true if a reminder is due for `slot` on `todayStr` ("YYYY-MM-DD").
 * A 5-minute slot (e.g. "2-12:20") matches any reminder.at in [12:20, 12:25).
 */
export function isReminderDue(reminder, slot, todayStr) {
  if (!reminder || reminder.paused) return false;
  if (reminder.last_sent === todayStr) return false;
  const [dayStr, timeStr] = String(slot).split("-");
  const day = Number(dayStr);
  if (!Array.isArray(reminder.days) || !reminder.days.includes(day)) return false;
  const [sh, sm] = String(timeStr || "").split(":").map(Number);
  const [rh, rm] = String(reminder.at || "").split(":").map(Number);
  if ([sh, sm, rh, rm].some(Number.isNaN)) return false;
  const slotMin = sh * 60 + sm;
  const remMin = rh * 60 + rm;
  return remMin >= slotMin && remMin < slotMin + 5;
}

/**
 * Build an honest notification title + body from ranked trip results
 * (from status-engine.js evaluateTrip).
 */
export function formatNotificationMessage(rankedTrips, leadMin = 10) {
  const title = `CafeQ — break in ${leadMin} min`;
  const fresh = (rankedTrips || []).filter((t) => t.status?.level !== "unknown");

  if (fresh.length === 0) {
    return {
      title,
      body: "No recent reports — open CafeQ or report when you get there.",
    };
  }

  const bestGo = fresh.find((t) => t.verdict === "Go");
  const top = bestGo || fresh[0];
  const wait = top.status.waitMin != null ? `~${top.status.waitMin} min est.` : "wait est. unavailable";
  const conf = top.status.confidence ? `, ${top.status.confidence} confidence` : "";
  const prefix = bestGo ? "🟢" : "🟡";
  let body = `${prefix} ${top.cafe.name}: ${wait}${conf}.`;

  const other = fresh.find((t) => t.cafe.id !== top.cafe.id);
  if (other && other.status.level === "red") {
    body += ` ${other.cafe.name} is packed.`;
  }
  return { title, body };
}
