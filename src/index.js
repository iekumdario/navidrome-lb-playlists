// Plugin entry point. Navidrome calls the exported functions below.
//   nd_on_init            - when the plugin is loaded (Lifecycle capability)
//   nd_scheduler_callback - when one of our schedules fires (SchedulerCallback capability)

const host = require("./host");
const { getUserConfigs, getSettings } = require("./config");
const { runDaily, resetBackfill } = require("./jobs");
const { dailyTime, cronOf, shifted, fmt } = require("./schedule");

const PREFIX = "lbp-";
const DAILY = PREFIX + "daily";
// Twelve hours after DAILY: only imports the ListenBrainz "created for you" playlists.
// ListenBrainz generates them in each user's own morning, so one run a day can be up to a day late.
const SECOND = PREFIX + "created-for";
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
    tryCancel(SECOND);
    const time = dailyTime(Config.get("dailyRunTime"));
    const second = shifted(time, 12);
    host.scheduleRecurring(DAILY, cronOf(time), "daily");
    host.scheduleRecurring(SECOND, cronOf(second), "created-for");
    console.info(
      "Scheduled " + DAILY + " every day at " + fmt(time) + " and " + SECOND + " at " + fmt(second) + " (server time)"
    );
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
  const scope = input.scheduleId === SECOND ? "createdFor" : "all";
  console.info((scope === "all" ? "Daily run" : "ListenBrainz playlist check") + " for " + users.length + " user(s)");
  runDaily(users, getSettings(), Date.now(), scope);
  return 0;
}

module.exports = { nd_on_init, nd_scheduler_callback };
