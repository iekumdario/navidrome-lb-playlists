// Time of the daily run.
//
// An admin can set one ("HH:MM", server time). Otherwise a random time is picked the first time the
// plugin loads and kept in the KV store, so installs don't all query ListenBrainz at the same
// moment, and each install still runs at the same time every day.

const host = require("./host");

const KV_KEY = "schedule:daily";

/** "HH:MM" -> { hour, minute }, or null if it isn't a valid time. */
function parseTime(text) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(text == null ? "" : String(text));
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

const isTime = (t) => t && Number.isInteger(t.hour) && Number.isInteger(t.minute) && t.hour >= 0 && t.hour <= 23 && t.minute >= 0 && t.minute <= 59;

/** Returns { hour, minute }. `rng` is injectable for tests. */
function dailyTime(configured, rng = Math.random) {
  if (configured != null && String(configured).trim() !== "") {
    const fixed = parseTime(configured);
    if (fixed) return fixed;
    console.warn("Ignoring invalid daily run time '" + String(configured).slice(0, 20) + "' (expected HH:MM); using the random one");
  }
  const stored = host.kvGet(KV_KEY);
  if (isTime(stored)) return { hour: stored.hour, minute: stored.minute };
  const picked = { hour: Math.floor(rng() * 24), minute: Math.floor(rng() * 60) };
  host.kvSet(KV_KEY, picked);
  return picked;
}

const cronOf = (t) => t.minute + " " + t.hour + " * * *";
/** The same minute, `hours` later in the day. */
const shifted = (t, hours) => ({ hour: (t.hour + hours) % 24, minute: t.minute });
const fmt = (t) => String(t.hour).padStart(2, "0") + ":" + String(t.minute).padStart(2, "0");

module.exports = { dailyTime, cronOf, shifted, fmt, parseTime };
