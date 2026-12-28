// ListenBrainz API client.
// Docs: https://listenbrainz.readthedocs.io/en/latest/users/api/index.html

const { httpSend } = require("./host");

const API = "https://api.listenbrainz.org/1";
// ListenBrainz requires an identifying User-Agent: "Application name/<version> ( contact-url )".
// __VERSION__ is filled in from package.json by esbuild (see esbuild.js); it is undefined in tests.
const VERSION = typeof __VERSION__ === "undefined" ? "dev" : __VERSION__;
const USER_AGENT = "navidrome-lb-playlists/" + VERSION + " ( https://github.com/iekumdario/navidrome-lb-playlists )";
const JSPF_EXT = "https://musicbrainz.org/doc/jspf#playlist";
const JSPF_TRACK_EXT = "https://musicbrainz.org/doc/jspf#track";

class ListenBrainzError extends Error {
  constructor(path, statusCode, body) {
    super("ListenBrainz " + path + " -> HTTP " + statusCode + ": " + (body || "").slice(0, 200));
    this.statusCode = statusCode;
  }
}

function get(path, token) {
  const headers = { Accept: "application/json", "User-Agent": USER_AGENT };
  if (token) headers.Authorization = "Token " + token;
  const resp = httpSend({ url: API + path, headers });
  if (resp.statusCode === 204) return null; // e.g. stats not calculated yet
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new ListenBrainzError(path, resp.statusCode, resp.body);
  }
  return JSON.parse(resp.body);
}

/**
 * Returns true if the ListenBrainz user exists, false if ListenBrainz says it doesn't (404).
 * Other failures (network, 5xx, rate limiting) are thrown so they aren't mistaken for "missing".
 */
function userExists(lbUser, token) {
  try {
    get("/user/" + encodeURIComponent(lbUser) + "/listen-count", token);
    return true;
  } catch (e) {
    if (e instanceof ListenBrainzError && e.statusCode === 404) return false;
    throw e;
  }
}

/** Text from ListenBrainz shown in Navidrome: a plain string, no control characters, bounded length. */
function cleanText(value, max = 200) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

function mbidFromUrl(url) {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(url || "");
  return m ? m[1] : undefined;
}

/**
 * Lists the "created for you" playlists (metadata only, newest first).
 * Returns [{ mbid, title, kind, createdAt }], where kind is the generator tag,
 * e.g. "daily-jams", "weekly-jams", "weekly-exploration".
 */
function listCreatedForPlaylists(lbUser, token) {
  const data = get("/user/" + encodeURIComponent(lbUser) + "/playlists/createdfor?count=100", token);
  const list = data && Array.isArray(data.playlists) ? data.playlists : [];
  return list.filter((e) => e && e.playlist).map(({ playlist: p }) => {
    const meta = (p.extension && p.extension[JSPF_EXT]) || {};
    const algo = (meta.additional_metadata && meta.additional_metadata.algorithm_metadata) || {};
    return {
      mbid: mbidFromUrl(p.identifier),
      title: cleanText(p.title),
      kind: cleanText(algo.source_patch, 50),
      createdAt: p.date,
    };
  });
}

/** Fetches a playlist's tracks as matcher SongRefs. */
function getPlaylistSongs(mbid, token) {
  const full = get("/playlist/" + mbid, token);
  const tracks = (full && full.playlist && full.playlist.track) || [];
  return tracks.map((t) => {
    const id = Array.isArray(t.identifier) ? t.identifier[0] : t.identifier;
    const ext = (t.extension && t.extension[JSPF_TRACK_EXT]) || {};
    return {
      name: t.title,
      mbid: mbidFromUrl(id),
      artist: t.creator,
      album: t.album,
      durationMs: t.duration || undefined,
      artistMbid: ext.artist_identifiers ? mbidFromUrl(ext.artist_identifiers[0]) : undefined,
    };
  });
}

/**
 * Top recordings from ListenBrainz stats.
 * range: "all_time" | "month" (previous calendar month) | "year" (previous calendar year) | ...
 * Returns { songs: [SongRef], fromTs, toTs, lastUpdated } (unix seconds),
 * or null when ListenBrainz hasn't calculated these stats yet.
 */
function getTopRecordings(lbUser, token, range, count) {
  const data = get(
    "/stats/user/" + encodeURIComponent(lbUser) + "/recordings?range=" + range + "&count=" + Math.min(count, 1000),
    token
  );
  const p = data && data.payload;
  if (!p) return null;
  return {
    fromTs: p.from_ts,
    toTs: p.to_ts,
    lastUpdated: p.last_updated,
    songs: (p.recordings || []).map((r) => ({
      name: r.track_name,
      mbid: r.recording_mbid || undefined,
      artist: r.artist_name,
      album: r.release_name,
    })),
  };
}

module.exports = { ListenBrainzError, cleanText, userExists, listCreatedForPlaylists, getPlaylistSongs, getTopRecordings };
