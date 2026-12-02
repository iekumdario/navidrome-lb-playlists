// Plugin entry point. Navidrome calls the exported functions below.
//   nd_on_init            - when the plugin is loaded (Lifecycle capability)
//   nd_scheduler_callback - when one of our schedules fires (SchedulerCallback capability)

const host = require("./host");
const { getUserConfigs, getSettings } = require("./config");
const { runDaily, resetBackfill } = require("./jobs");
const { dailyTime, cronOf, fmt } = require("./schedule");

const PREFIX = "lbp-";
const DAILY = PREFIX + "daily";
const INITIAL_RUN = PREFIX + "initial";
// Schedules used by earlier versions of this plugin.
const LEGACY = [PREFIX + "weekly", PREFIX + "monthly", PREFIX + "yearly"];

function tryCancel(id) {
  try {
    host.cancelSchedule(id);
  } catch (e) {
    // not scheduled
  }
}

function nd_on_init() {
  try {
    LEGACY.forEach(tryCancel);
    tryCancel(DAILY); // avoid duplicates when the plugin reloads
    const time = dailyTime(Config.get("dailyRunTime"));
    host.scheduleRecurring(DAILY, cronOf(time), "daily");
    console.info("Scheduled " + DAILY + " every day at " + fmt(time) + " server time (" + cronOf(time) + ")");
    // Rebuild any missing earlier-year Wrapped playlists (first run, or the plugin was re-enabled).
    try {
      resetBackfill(getUserConfigs());
    } catch (e) {
      console.warn("Could not reset Wrapped backfill: " + e);
    }
    // Populate playlists shortly after the plugin is enabled, instead of waiting for the first cron.
    host.scheduleOneTime(INITIAL_RUN, 30, "daily");
    Host.outputString(JSON.stringify({}));
  } catch (e) {
    console.error("init failed: " + e);
    Host.outputString(JSON.stringify({ error: String(e) }));
  }
  return 0;
}

function nd_scheduler_callback() {
  const input = JSON.parse(Host.inputString() || "{}");
  if (!input.scheduleId || !input.scheduleId.startsWith(PREFIX)) return 0;

  const users = getUserConfigs();
  if (!users.length) {
    console.warn("No users to generate playlists for (check the plugin's user permissions)");
    return 0;
  }
  console.info("Daily run for " + users.length + " user(s)");
  runDaily(users, getSettings());
  return 0;
}

module.exports = { nd_on_init, nd_scheduler_callback };
