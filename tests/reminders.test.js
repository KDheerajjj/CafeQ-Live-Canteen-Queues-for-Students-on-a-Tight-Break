import test from "node:test";
import assert from "node:assert/strict";
import {
  computeDueSlots,
  isReminderDue,
  formatNotificationMessage,
  toIstParts,
} from "../scripts/reminders-lib.js";

test("computeDueSlots: returns 5-min slots capped at last 15 minutes", () => {
  // 2026-12-08T06:52:00Z = 12:22 IST (weekday 2 = Tue)
  const now = new Date("2026-12-08T06:52:00Z");
  const slots = computeDueSlots(now);
  assert.deepEqual(slots, ["2-12:10", "2-12:15", "2-12:20"]);
});

test("computeDueSlots: handles midnight rollover & weekday boundary in IST", () => {
  // 18:32 UTC = 00:02 IST next day (Wed = 3), 15 min ago was Tue 23:47 (2-23:50)
  const now = new Date("2026-12-08T18:32:00Z");
  const slots = computeDueSlots(now);
  assert.deepEqual(slots, ["2-23:50", "2-23:55", "3-00:00"]);
});

test("computeDueSlots: late run (>15 min) caps at last 15 min and avoids duplicates", () => {
  const now = new Date("2026-12-08T07:00:00Z"); // 12:30 IST
  const lastRun = new Date("2026-12-08T06:30:00Z").getTime(); // 30 min ago
  const slots = computeDueSlots(now, lastRun);
  assert.deepEqual(slots, ["2-12:20", "2-12:25", "2-12:30"]);
});

test("isReminderDue: enforces last_sent deduplication and 5-min bucket matching", () => {
  const rem = { id: "r1", at: "12:20", days: [1, 2, 3, 4, 5], paused: false, last_sent: null };
  assert.equal(isReminderDue(rem, "2-12:20", "2026-12-08"), true);

  // Non-multiple-of-5 minute falls into its 5-min bucket
  const oddMin = { ...rem, at: "12:21" };
  assert.equal(isReminderDue(oddMin, "2-12:20", "2026-12-08"), true);
  assert.equal(isReminderDue(oddMin, "2-12:25", "2026-12-08"), false);

  const sentToday = { ...rem, last_sent: "2026-12-08" };
  assert.equal(isReminderDue(sentToday, "2-12:20", "2026-12-08"), false);
  assert.equal(isReminderDue(sentToday, "2-12:20", "2026-12-09"), true);

  const paused = { ...rem, paused: true };
  assert.equal(isReminderDue(paused, "2-12:20", "2026-12-08"), false);
});

test("formatNotificationMessage: honest no-data message when all cafes unknown", () => {
  const msg = formatNotificationMessage(
    [{ cafe: { id: "c1", name: "Mingos" }, status: { level: "unknown" }, verdict: "Unknown" }],
    10
  );
  assert.equal(msg.title, "CafeQ — break in 10 min");
  assert.match(msg.body, /No recent reports/i);
});

test("formatNotificationMessage: picks best Go cafe with est. and confidence", () => {
  const msg = formatNotificationMessage(
    [
      {
        cafe: { id: "c1", name: "Mingos Canteen" },
        status: { level: "green", waitMin: 2, confidence: "high" },
        verdict: "Go",
      },
      {
        cafe: { id: "c2", name: "M M Foods" },
        status: { level: "red", waitMin: 12, confidence: "low" },
        verdict: "Skip",
      },
    ],
    10
  );
  assert.match(msg.body, /Mingos Canteen: ~2 min est\., high confidence/);
  assert.match(msg.body, /M M Foods is packed/);
});
