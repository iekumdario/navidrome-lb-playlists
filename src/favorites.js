// "Forgotten Favorites": songs the user favorited but hasn't played in a while.
//
// getStarred2 returns every starred song with its "played" date (the OpenSubsonic last-played
// time, which Navidrome fills in). It has no paging, so the whole list comes in one response;
// only song IDs are kept from it.

const host = require("./host");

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

/** Returns up to SIZE random song IDs. `nowMs` and `rng` are injectable for tests. */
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
  return ids.slice(0, SIZE);
}

module.exports = { forgottenFavorites, SIZE, FORGOTTEN_AFTER_DAYS };
