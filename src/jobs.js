// Playlist generators.
//
// Everything runs from a single daily schedule. ListenBrainz is often late
// (stats and "created for you" playlists can lag by weeks), so instead of
// running each generator on a fixed weekly/monthly date, the daily run checks
// whether there's something new and only then updates the playlist:
//
//  - "Created for you" playlists are imported when ListenBrainz has a playlist
//    we haven't imported yet (tracked by its MBID).
//  - Top 100 / On Repeat / Wrapped run once per period (month or year). With the
//    ListenBrainz source, a run only counts if the stats cover the expected
//    period; otherwise we try again the next day. Those stats can also come from
//    another server with the same API (the "statsServer" setting).
//
// Progress is kept in the KV store under "state:<user>:<generator>".

const lb = require("./listenbrainz");
const nd = require("./navidrome");
const host = require("./host");
const { pickSongs } = require("./exploration");
const { forgottenFavorites, FORGOTTEN_AFTER_DAYS } = require("./favorites");

const DAY = 24 * 60 * 60;
const OVERFETCH = 2; // request extra songs from stats so unmatched ones don't shrink the playlist

// ---- Time helpers (UTC, unix seconds) ---------------------------------------------

const utc = (y, m) => Date.UTC(y, m, 1) / 1000; // m is 0-based and may overflow
const fmtDay = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);

/** ISO 8601 week as "YYYY-Www" (weeks start on Monday, UTC). */
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // Thursday of this week decides the year
  const week = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  return t.getUTCFullYear() + "-W" + String(week).padStart(2, "0");
}

function calendar(nowMs) {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  return {
    now: Math.floor(nowMs / 1000),
    year: y,
    monthKey: d.toISOString().slice(0, 7), // "2026-11"
    weekKey: isoWeek(d), // "2026-W45"
    startOfMonth: utc(y, m),
    startOfPrevMonth: utc(y, m - 1),
    startOfPrevYear: Date.UTC(y - 1, 0, 1) / 1000,
  };
}

// ---- State --------------------------------------------------------------------------

/** Data source ("navidrome" | "listenbrainz") for a Top 100 / Wrapped / On Repeat playlist. */
const sourceOf = (user, flag) => user[flag + "Source"];

/** Names where a playlist's data comes from: "navidrome", "listenbrainz" or the custom server's address. */
function sourceName(user, flag, settings) {
  const source = sourceOf(user, flag);
  return source === "listenbrainz" && settings.statsServer ? settings.statsServer : source;
}

/** The server a ListenBrainz-sourced playlist is built from. Only ListenBrainz makes "created for you" playlists. */
function serverOf(user, flag, settings) {
  return settings.statsServer && !(flag in CREATED_FOR)
    ? lb.statsServer(settings.statsServer, user.statsToken)
    : lb.listenBrainz(user.listenbrainzToken);
}

const stateKey = (user, gen) => "state:" + user.username + ":" + gen;
const getState = (user, gen) => host.kvGet(stateKey(user, gen)) || {};
const setState = (user, gen, value) => host.kvSet(stateKey(user, gen), value);

// ---- ListenBrainz "created for you" playlists -----------------------------------------

const CREATED_FOR = {
  dailyJams: { kind: "daily-jams", name: "Daily Jams" },
  weeklyJams: { kind: "weekly-jams", name: "Weekly Jams" },
  weeklyExploration: { kind: "weekly-exploration", name: "Weekly Exploration" },
};

function importCreatedFor(flag, user, ctx) {
  const def = CREATED_FOR[flag];
  // The list is fetched once per user per run and shared by all three playlists.
  const newest = ctx.createdForList(user).find((p) => p.kind === def.kind) ||
    ctx.createdForList(user).find((p) => !p.kind && p.title.toLowerCase().includes(def.name.toLowerCase()));
  if (!newest || !newest.mbid) {
    console.info("No ListenBrainz '" + def.kind + "' playlist yet for " + user.listenbrainzUser);
    return;
  }
  const state = getState(user, flag);
  if (state.mbid === newest.mbid) {
    console.debug(def.name + " for " + user.username + " is up to date (" + newest.title + ")");
    return;
  }
  const songs = lb.getPlaylistSongs(newest.mbid, user.listenbrainzToken);
  const ids = nd.matchToLibrary(songs, user.username);
  const saved = save(ctx, user, flag, def.name, ids, newest.title + " (from ListenBrainz)");
  // Remember this playlist even when it had too few matches, so it isn't re-fetched every day.
  setState(user, flag, { mbid: newest.mbid, title: newest.title, createdAt: newest.createdAt, skipped: !saved });
}

/**
 * Writes a generated playlist, adding the configured name prefix. Leaves the existing playlist
 * untouched when fewer than `minMatches` songs were found. Returns true if it was written.
 */
function save(ctx, user, key, name, ids, comment) {
  const { playlistPrefix, minMatches } = ctx.settings;
  if (ids.length < minMatches) {
    console.warn(
      "Not updating '" + name + "' for " + user.username + ": only " + ids.length +
        " song(s) found in the library (minimum is " + minMatches + ")"
    );
    return false;
  }
  nd.upsertPlaylist(user.username, key, playlistPrefix + name, ids, comment);
  return true;
}

// ---- Period-based playlists --------------------------------------------------------------
// run() returns true when the period is finished (playlist written, or skipped for having too
// few songs), false when the ListenBrainz stats are stale (retried on the next daily run).

/** Fetches stats from ListenBrainz or the custom server and returns matched song IDs, or null if `isFresh` rejects them. */
function lbTopSongs(user, flag, ctx, range, limit, isFresh, label) {
  const server = serverOf(user, flag, ctx.settings);
  const stats = lb.getTopRecordings(user.listenbrainzUser, server, range, limit * OVERFETCH);
  if (!stats) {
    console.info(label + ": " + server.name + " hasn't calculated '" + range + "' stats for " + user.listenbrainzUser + " yet; will retry tomorrow");
    return null;
  }
  if (!isFresh(stats)) {
    console.info(
      label + ": " + server.name + " '" + range + "' stats for " + user.listenbrainzUser + " still cover " +
        fmtDay(stats.fromTs) + " to " + fmtDay(stats.toTs) + " (computed " + fmtDay(stats.lastUpdated) + "); will retry tomorrow"
    );
    return null;
  }
  return nd.matchToLibrary(stats.songs, user.username).slice(0, limit);
}

const PERIODIC = {
  topAllTime: {
    period: (cal) => cal.monthKey,
    run(user, ctx) {
      const { cal } = ctx;
      const ids =
        sourceOf(user, "topAllTime") === "listenbrainz"
          ? lbTopSongs(user, "topAllTime", ctx, "all_time", 100, (s) => s.lastUpdated >= cal.startOfMonth, "Top 100")
          : nd.topPlayed(user.username, undefined, undefined, 100);
      if (!ids) return false;
      save(ctx, user, "topAllTime", "Top 100 All Time", ids, "Most played songs of all time");
      return true;
    },
  },

  onRepeat: {
    period: (cal) => cal.monthKey,
    run(user, ctx) {
      const { cal } = ctx;
      // ListenBrainz "month" = previous calendar month; Navidrome = rolling 30 days.
      const ids =
        sourceOf(user, "onRepeat") === "listenbrainz"
          ? lbTopSongs(user, "onRepeat", ctx, "month", 50, (s) => s.fromTs === cal.startOfPrevMonth, "On Repeat")
          : nd.topPlayed(user.username, cal.now - 30 * DAY, cal.now, 50);
      if (!ids) return false;
      save(ctx, user, "onRepeat", "On Repeat", ids, "Most played songs of the last month");
      return true;
    },
  },

  libraryExploration: {
    period: (cal) => cal.weekKey,
    run(user, ctx) {
      const ids = pickSongs(user.username);
      if (!ids) {
        console.info("Library Exploration: " + user.username + " has no play history yet; will retry tomorrow");
        return false;
      }
      save(ctx, user, "libraryExploration", "Library Exploration", ids, "Songs you haven't played, similar to what you listen to");
      return true;
    },
  },

  forgottenFavorites: {
    period: (cal) => cal.weekKey,
    run(user, ctx) {
      const ids = forgottenFavorites(user.username, ctx.cal.now * 1000);
      save(ctx, user, "forgottenFavorites", "Forgotten Favorites", ids, "Favorites, then most played songs, you haven't played in over " + FORGOTTEN_AFTER_DAYS + " days");
      return true;
    },
  },

  yearlyWrapped: {
    period: (cal) => String(cal.year),
    run(user, ctx) {
      const { cal } = ctx;
      const lastYear = cal.year - 1;
      if (sourceOf(user, "yearlyWrapped") === "listenbrainz") {
        // Earlier years come from another endpoint: see backfillFromReports.
        const ids = lbTopSongs(user, "yearlyWrapped", ctx, "year", 100, (s) => s.fromTs === cal.startOfPrevYear, "Wrapped");
        if (!ids) return false;
        saveWrapped(ctx, user, lastYear, ids);
        return true;
      }
      saveWrapped(ctx, user, lastYear, nd.topPlayed(user.username, ...yearBounds(lastYear), 100));
      return true;
    },
  },
};

function yearBounds(year) {
  return [Date.UTC(year, 0, 1) / 1000, Date.UTC(year + 1, 0, 1) / 1000 - 1];
}

function saveWrapped(ctx, user, year, ids) {
  return ids.length > 0 && save(ctx, user, "wrapped:" + year, year + " Wrapped", ids, "Most played songs of " + year);
}

// ---- Wrapped backfill ---------------------------------------------------------------------
// Builds "<year> Wrapped" for every earlier year that has listening data, walking back from the
// year before last down to the year of the user's first play. Runs on the first run for a user and again after the
// plugin is (re-)enabled (nd_on_init calls resetBackfill). Years that already have a playlist are
// skipped, so repeating it is cheap. With the ListenBrainz source, see backfillFromReports.
//
// When the source of Wrapped changes, the years that have a playlist are made again from the new one, in the same
// playlist. A year keeps its playlist if the new source has too little for it, and a playlist the user deleted
// stays deleted.

const BACKFILL = "wrappedBackfill";
const FIRST_REPORT = 2002; // ListenBrainz has no reports for earlier years
const REBUILD = "wrappedRebuild"; // { source, years: [still to make again from it] }
const wrappedOf = (user, year) => host.kvGet("playlist:" + user.username + ":wrapped:" + year);

/** The years whose playlist has to be made again. Playlists from before this was remembered count as up to date. */
function yearsToRebuild(flag, user, ctx) {
  const source = sourceName(user, flag, ctx.settings);
  let { source: before, years = [] } = getState(user, REBUILD);
  if (before !== source) {
    years = [];
    for (let y = ctx.cal.year - 2; before && y >= FIRST_REPORT; y--) if (wrappedOf(user, y)) years.push(y);
    host.kvDelete(stateKey(user, BACKFILL)); // the new source may also have years without a playlist
  }
  if (years.length) {
    const ids = nd.ownPlaylistIds(user.username);
    years = years.filter((y) => ids.has((wrappedOf(user, y) || {}).id));
  }
  setState(user, REBUILD, { source, years });
  return years;
}

function rebuilt(user, year) {
  const state = getState(user, REBUILD);
  if (state.years.includes(year)) setState(user, REBUILD, { ...state, years: state.years.filter((y) => y !== year) });
}

function runWrappedBackfill(flag, user, ctx) {
  const rebuild = yearsToRebuild(flag, user, ctx);
  if (sourceOf(user, flag) !== "navidrome") return backfillFromReports(flag, user, ctx, rebuild);
  const state = getState(user, BACKFILL);
  if (state.done) return;

  const first = nd.firstScrobbleTimestamp(user.username);
  const earliest = first == null ? Infinity : new Date(first * 1000).getUTCFullYear();
  for (let y = ctx.cal.year - 2; y >= earliest; y--) {
    if (wrappedOf(user, y) && !rebuild.includes(y)) continue;
    const ids = nd.topPlayed(user.username, ...yearBounds(y), 100);
    saveWrapped(ctx, user, y, ids); // empty years are skipped; a gap doesn't hide earlier years
    rebuilt(user, y);
  }
  setState(user, BACKFILL, { done: true, at: ctx.cal.now });
}

// With the ListenBrainz source, each earlier year has its own "Year in Music" report, one request each. Nothing says
// which years have data, so all are tried back to FIRST_REPORT, a few per run to go easy on ListenBrainz. The state
// remembers the outcome per year, for one server and user name:
//   empty - years without songs. Not asked for again.
//   later - years that had no report (404), or too few songs in the library, with the month that was found out.
//           Tried again the next month.

const REPORTS = "wrappedReports";
const REPORTS_PER_RUN = 5; // a custom server is the user's own, so it isn't limited

function backfillFromReports(flag, user, ctx, rebuild) {
  const { cal } = ctx;
  const server = serverOf(user, flag, ctx.settings);
  let state = getState(user, REPORTS);
  if (state.server !== server.base || state.lbUser !== user.listenbrainzUser) {
    state = { server: server.base, lbUser: user.listenbrainzUser, empty: [], later: {} };
  }
  let left = ctx.settings.statsServer ? Infinity : REPORTS_PER_RUN;
  for (let y = cal.year - 2; y >= FIRST_REPORT && left > 0; y--) {
    if (state.empty.includes(y) && rebuild.includes(y)) rebuilt(user, y); // nothing to make it from
    if ((wrappedOf(user, y) && !rebuild.includes(y)) || state.empty.includes(y) || state.later[y] === cal.monthKey) continue;
    left--;
    const songs = lb.getYearRecordings(user.listenbrainzUser, server, y); // a failure ends this run; the next one goes on here
    if (songs && !songs.length) {
      state.empty.push(y);
      rebuilt(user, y);
    } else if (!songs || !saveWrapped(ctx, user, y, nd.matchToLibrary(songs, user.username).slice(0, 100))) {
      state.later[y] = cal.monthKey;
    } else {
      delete state.later[y];
      rebuilt(user, y);
    }
    setState(user, REPORTS, state);
  }
}

/**
 * Makes the next run backfill Wrapped again (called when the plugin is loaded). Only ListenBrainz's empty years stay
 * remembered: asking a custom server again is cheap, and it may have got more listens.
 */
function resetBackfill(users) {
  for (const user of users) {
    host.kvDelete(stateKey(user, BACKFILL));
    const state = getState(user, REPORTS);
    if (state.server === lb.listenBrainz().base) setState(user, REPORTS, { ...state, later: {} });
    else if (state.server) host.kvDelete(stateKey(user, REPORTS));
  }
}

function runPeriodic(flag, user, ctx) {
  const gen = PERIODIC[flag];
  const period = gen.period(ctx.cal);
  const state = getState(user, flag);
  // Regenerate if this period hasn't been done yet, or the user switched data source or server.
  const source = sourceName(user, flag, ctx.settings);
  if (state.period === period && state.source === source) return;
  if (gen.run(user, ctx)) {
    setState(user, flag, { period, source, at: ctx.cal.now });
  }
}

// ---- ListenBrainz account check -------------------------------------------------
// Auto-enrolled users are assumed to have the same ListenBrainz username as their
// Navidrome username. When that account doesn't exist, the result is remembered in
// the KV store for a week so we don't query ListenBrainz on every run. Setting a
// different "listenbrainzUser" in the config triggers a fresh check right away.
// (Plugins can't write to their own config, so this lives in the KV store.)
// A custom stats server is checked separately and on every run: it is the user's own,
// so there's no need to spare it, and a name added there works the next day.

const MISSING_TTL = 7 * DAY;

function needsListenBrainz(user, flag) {
  return flag in CREATED_FOR || sourceOf(user, flag) === "listenbrainz";
}

/** Returns true if the user exists on the server. Cached per run and server in `cache`. */
function accountAvailable(user, server, cache) {
  const cacheKey = server.base + " " + user.username;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const custom = server.name !== "ListenBrainz";
  const kvKey = "lb-missing:" + user.username;
  const missing = custom ? null : host.kvGet(kvKey);
  let ok;
  if (missing && missing.lbUser === user.listenbrainzUser) {
    ok = false; // known missing; the KV entry expires after MISSING_TTL
  } else {
    try {
      ok = lb.userExists(user.listenbrainzUser, server);
    } catch (e) {
      // The server is down or rate limiting: skip it for this user until the next run instead
      // of retrying once per playlist.
      console.warn(server.name + " check failed for " + user.listenbrainzUser + "; skipping its playlists this run: " + e);
      cache.set(cacheKey, false);
      return false;
    }
    if (ok) {
      if (missing) host.kvDelete(kvKey);
    } else if (custom) {
      console.warn(
        "User '" + user.listenbrainzUser + "' not found on the stats server for Navidrome user '" + user.username +
          "'. Skipping the playlists that use it; will check again on the next run."
      );
    } else {
      host.kvSetWithTtl(kvKey, { lbUser: user.listenbrainzUser, checkedAt: Date.now() }, MISSING_TTL);
      console.warn(
        "ListenBrainz user '" + user.listenbrainzUser + "' not found for Navidrome user '" + user.username +
          "'. Skipping ListenBrainz playlists for a week. Set 'ListenBrainz username' for this user in the plugin settings to fix it."
      );
    }
  }
  cache.set(cacheKey, ok);
  return ok;
}

// ---- Daily run ------------------------------------------------------------------------

const GENERATORS = [
  ...Object.keys(CREATED_FOR).map((flag) => [flag, importCreatedFor]),
  ...Object.keys(PERIODIC).map((flag) => [flag, runPeriodic]),
  ["yearlyWrapped", runWrappedBackfill],
];

/**
 * Runs every enabled generator for every user.
 * settings: { playlistPrefix, minMatches, statsServer }. `nowMs` is injectable for tests.
 * With scope "createdFor" only the ListenBrainz "created for you" imports run, so the
 * twelve-hours-later run costs nothing for users who don't have those playlists turned on.
 */
function runDaily(users, settings, nowMs = Date.now(), scope = "all") {
  const lbCache = new Map();
  const lists = new Map();
  const ctx = {
    settings,
    cal: calendar(nowMs),
    createdForList(user) {
      if (!lists.has(user.username)) {
        lists.set(user.username, lb.listCreatedForPlaylists(user.listenbrainzUser, user.listenbrainzToken));
      }
      return lists.get(user.username);
    },
  };

  for (const user of users) {
    for (const [flag, run] of GENERATORS) {
      if (!user[flag]) continue;
      if (scope === "createdFor" && !(flag in CREATED_FOR)) continue;
      try {
        if (needsListenBrainz(user, flag) && !accountAvailable(user, serverOf(user, flag, settings), lbCache)) continue;
        run(flag, user, ctx);
      } catch (e) {
        // One failing user/playlist must not stop the others.
        console.error(flag + " failed for " + user.username + ": " + e);
      }
    }
  }
}

module.exports = { runDaily, resetBackfill, calendar };
