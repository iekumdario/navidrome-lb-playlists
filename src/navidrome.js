// Navidrome-side helpers: playlist upsert, matching, play-history stats.

const host = require("./host");

/** IDs of the playlists this user owns. getPlaylists also lists other users' public ones. */
function ownPlaylistIds(username) {
  const lists = host.subsonic("getPlaylists", username).playlists;
  const all = (lists && lists.playlist) || [];
  return new Set(all.filter((p) => String(p.owner || "").toLowerCase() === username.toLowerCase()).map((p) => p.id));
}

/**
 * Creates or replaces the songs of the playlist identified by `key` for `username`.
 * The playlist ID is remembered in the KV store so renames by the user don't create duplicates.
 */
function upsertPlaylist(username, key, name, songIds, comment) {
  const kvKey = "playlist:" + username + ":" + key;
  const known = host.kvGet(kvKey);

  // Make sure the stored playlist still exists (the user may have deleted it).
  let playlistId = null;
  if (known && known.id && ownPlaylistIds(username).has(known.id)) playlistId = known.id;

  // createPlaylist with playlistId replaces the playlist's songs.
  const params = { songId: songIds };
  if (playlistId) params.playlistId = playlistId;
  else params.name = name;
  const resp = host.subsonic("createPlaylist", username, params);
  const id = playlistId || (resp.playlist && resp.playlist.id);

  if (id) {
    host.subsonic("updatePlaylist", username, { playlistId: id, name, comment: comment || "" });
    host.kvSet(kvKey, { id, updatedAt: Date.now() });
  }
  console.info("Updated playlist '" + name + "' for " + username + " (" + songIds.length + " songs)");
  return id;
}

/** Maps external SongRefs to library song IDs, dropping unmatched/duplicate songs. */
function matchToLibrary(songs, username) {
  if (!songs.length) return [];
  const tracks = host.matchSongs(songs, username);
  const seen = new Set();
  const ids = [];
  tracks.forEach((t) => {
    if (t && t.id && !t.missing && !seen.has(t.id)) {
      seen.add(t.id);
      ids.push(t.id);
    }
  });
  console.info("Matched " + ids.length + "/" + songs.length + " songs for " + username);
  return ids;
}

/** Most-played song IDs in [from, to] (unix seconds) from Navidrome play history. */
function topPlayed(username, from, to, limit) {
  const counts = new Map();
  host.forEachScrobble(username, from, to, (s) => {
    counts.set(s.mediaFileId, (counts.get(s.mediaFileId) || 0) + 1);
  });
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

/**
 * Most-played song IDs (by plays before `cutoff`, unix seconds) that haven't been played since
 * `cutoff`. Songs in `exclude` are skipped.
 */
function topNotPlayedSince(username, cutoff, limit, exclude = new Set()) {
  const recent = new Set();
  host.forEachScrobble(username, cutoff, undefined, (s) => recent.add(s.mediaFileId));
  const counts = new Map();
  host.forEachScrobble(username, undefined, cutoff - 1, (s) => {
    if (!recent.has(s.mediaFileId) && !exclude.has(s.mediaFileId)) {
      counts.set(s.mediaFileId, (counts.get(s.mediaFileId) || 0) + 1);
    }
  });
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

module.exports = { upsertPlaylist, ownPlaylistIds, matchToLibrary, topPlayed, topNotPlayedSince, firstScrobbleTimestamp: host.firstScrobbleTimestamp };
