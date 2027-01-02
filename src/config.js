// Builds the list of users to generate playlists for.
//
// Every user the plugin has been granted access to (plugin settings > users) is
// enrolled automatically, using their Navidrome username as their ListenBrainz
// username. Entries in the optional "users" config array override that per user.

const { getUsers } = require("./host");

const DEFAULTS = {
  enabled: true,
  statsSource: "navidrome",
  // ListenBrainz-only playlists are opt-in, so the plugin works without ListenBrainz out of the box.
  weeklyJams: false,
  dailyJams: false,
  weeklyExploration: false,
  topAllTime: true,
  yearlyWrapped: true,
  onRepeat: true,
  libraryExploration: true,
  forgottenFavorites: true,
};

/** Reads the "users" override array. Arrays/objects arrive as JSON strings. */
function readOverrides() {
  const raw = Config.get("users");
  if (raw == null || raw === "") return [];
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      console.error("Invalid 'users' config (not JSON): " + e); // never log the value: it can hold tokens
      return [];
    }
  }
  if (!Array.isArray(parsed)) {
    console.error("Invalid 'users' config: expected an array, got " + typeof parsed);
    return [];
  }
  return parsed.filter((u) => u && typeof u.username === "string" && u.username.trim());
}

/** Drops empty strings so they don't overwrite defaults (e.g. a blank ListenBrainz username). */
function compact(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== "" && v != null) out[k] = v;
  }
  return out;
}

const SOURCES = ["navidrome", "listenbrainz"];
const SOURCE_FLAGS = ["topAllTime", "yearlyWrapped", "onRepeat"];

function getUserConfigs() {
  const overrides = new Map();
  for (const o of readOverrides()) overrides.set(o.username.trim().toLowerCase(), compact(o));

  const result = [];
  const seen = new Set();
  for (const u of getUsers()) {
    const key = u.userName.toLowerCase();
    seen.add(key);
    const cfg = Object.assign({}, DEFAULTS, { listenbrainzUser: u.userName }, overrides.get(key) || {});
    cfg.username = u.userName;
    // Each of Top 100 / Wrapped / On Repeat can have its own source; unset ones follow statsSource.
    for (const flag of SOURCE_FLAGS) {
      const key = flag + "Source";
      cfg[key] = SOURCES.includes(cfg[key]) ? cfg[key] : cfg.statsSource;
    }
    if (cfg.enabled) result.push(cfg);
  }

  for (const [key, o] of overrides) {
    if (!seen.has(key)) {
      console.warn("Config entry for '" + o.username + "' ignored: the plugin has no access to that user (check the plugin's user permissions)");
    }
  }
  return result;
}

/**
 * Base URL of a custom stats server, ending in "/1" like ListenBrainz's, or "" for ListenBrainz itself.
 * "192.168.1.10:8060" and "http://192.168.1.10:8060/1/" mean the same. Navidrome decides which hosts are allowed.
 */
function statsServerUrl(raw) {
  const url = (typeof raw === "string" ? raw : "").trim().replace(/\/+$/, "");
  if (!url) return "";
  return (/^https?:\/\//i.test(url) ? url : "http://" + url).replace(/\/1$/, "") + "/1";
}

/** Plugin-wide settings. Used as-is when the config has never been saved. */
function getSettings() {
  const prefix = Config.get("playlistPrefix");
  const min = parseInt(Config.get("minMatches"), 10);
  return {
    // Missing (never saved, or field cleared in the UI) -> default prefix.
    playlistPrefix: prefix == null ? "4U - " : String(prefix),
    statsServer: statsServerUrl(Config.get("statsServer")),
    minMatches: Number.isFinite(min) && min >= 1 ? min : 10,
  };
}

module.exports = { getUserConfigs, getSettings };
