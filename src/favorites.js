// "Forgotten Favorites": songs the user favorited but hasn't played in a while.
//
// getStarred2 returns every starred song with its "played" date (the OpenSubsonic last-played
// time, which Navidrome fills in). It has no paging, so the whole list comes in one response;
// only song IDs are kept from it.
//
// Users with few favorites get the rest of the playlist filled with their most played songs that
// also haven't been played in FORGOTTEN_AFTER_DAYS, from Navidrome's play history.

const host = require("./host");
const nd = require("./navidrome");

const SIZE = 50; // songs in the playlist
const FORGOTTEN_AFTER_DAYS = 90; // "a while": about three months

const asArray = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);

/** Starred and not played in the last FORGOTTEN_AFTER_DAYS. Never played counts as forgotten. */
function isForgotten(song, nowMs) {
  if (!song || !song.id || !song.starred) return false;
  if (!song.played) return true;
  const last = Date.parse(song.played);
  return isNaN(last) || nowMs - last > FORGOTTEN_AFTER_DAYS * 86400000;
}

/**
 * Returns up to SIZE song IDs: forgotten favorites in random order, then, if there aren't enough,
 * the most played forgotten songs. `nowMs` and `rng` are injectable for tests.
 */
function forgottenFavorites(username, nowMs = Date.now(), rng = Math.random) {
  console.debug("Forgotten Favorites: getStarred2");
  const resp = host.subsonic("getStarred2", username, {});
  const songs = asArray(resp.starred2 && resp.starred2.song);
  const ids = songs.filter((s) => isForgotten(s, nowMs)).map((s) => s.id);
  console.info("Forgotten Favorites: " + ids.length + " of " + songs.length + " favorites not played in " + FORGOTTEN_AFTER_DAYS + " days for " + username);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const picked = ids.slice(0, SIZE);
  if (picked.length >= SIZE) return picked;

  // Not enough favorites: fill up with the most played songs not played since the cutoff.
  const cutoff = Math.floor(nowMs / 1000) - FORGOTTEN_AFTER_DAYS * 86400;
  // Favorites played recently are excluded too, so "forgotten" holds for every song in the list.
  const exclude = new Set(songs.map((s) => s.id));
  const fill = nd.topNotPlayedSince(username, cutoff, SIZE - picked.length, exclude);
  console.info("Forgotten Favorites: adding " + fill.length + " most played songs not played in " + FORGOTTEN_AFTER_DAYS + " days for " + username);
  return picked.concat(fill);
}

module.exports = { forgottenFavorites, SIZE, FORGOTTEN_AFTER_DAYS };
