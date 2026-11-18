// Thin wrappers around Navidrome's host functions.
// Request/response shapes come from navidrome/plugins/host/*_gen.go.
// Go []byte fields are serialized as base64 strings in JSON.

const { utf8ToBase64, base64ToUtf8 } = require("./base64");

const fns = Host.getFunctions();

function call(name, request) {
  const fn = fns[name];
  if (!fn) throw new Error("host function not available: " + name);
  const mem = Memory.fromString(JSON.stringify(request || {}));
  const respOffset = fn(mem.offset);
  // Plugin memory blocks live until the whole plugin call ends unless freed, and one daily run
  // makes dozens of host calls with large responses. Free both blocks as soon as they're read.
  mem.free();
  const out = Memory.find(respOffset);
  const text = out ? out.readString() : "";
  if (out) out.free();
  const resp = JSON.parse(text || "{}");
  if (resp.error) throw new Error(name + ": " + resp.error);
  return resp;
}

// ---- HTTP -------------------------------------------------------------------

/** Returns { statusCode, headers, body } with body decoded as a UTF-8 string. */
function httpSend({ method = "GET", url, headers, body, timeoutMs = 10000 }) {
  const request = { method, url, headers, timeoutMs };
  if (body != null) request.body = utf8ToBase64(body);
  const { result } = call("http_send", { request });
  return {
    statusCode: result.statusCode,
    headers: result.headers || {},
    body: result.body ? base64ToUtf8(result.body) : "",
  };
}

// ---- Scheduler --------------------------------------------------------------

function scheduleRecurring(scheduleId, cronExpression, payload = "") {
  return call("scheduler_schedulerecurring", { scheduleId, cronExpression, payload }).newScheduleId;
}

function scheduleOneTime(scheduleId, delaySeconds, payload = "") {
  return call("scheduler_scheduleonetime", { scheduleId, delaySeconds, payload }).newScheduleId;
}

function cancelSchedule(scheduleId) {
  call("scheduler_cancelschedule", { scheduleId });
}

// ---- Subsonic API -----------------------------------------------------------

/**
 * Calls a Subsonic endpoint as `username`, e.g. subsonic("getPlaylists", "alice").
 * params: object whose values may be arrays (repeated query params).
 * Returns the inner "subsonic-response" object.
 */
function subsonic(endpoint, username, params = {}) {
  const qs = ["u=" + encodeURIComponent(username)];
  for (const [k, v] of Object.entries(params)) {
    for (const item of Array.isArray(v) ? v : [v]) {
      qs.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(item)));
    }
  }
  const { responseJson } = call("subsonicapi_call", { uri: endpoint + "?" + qs.join("&") });
  const resp = JSON.parse(responseJson || "{}")["subsonic-response"] || {};
  if (resp.status === "failed") {
    throw new Error(endpoint + ": " + JSON.stringify(resp.error));
  }
  return resp;
}

// ---- Matcher ----------------------------------------------------------------

/**
 * songs: [{ name, mbid?, isrc?, artist?, album?, durationMs? }]
 * Returns one entry per input (a Track object or null when unmatched).
 */
function matchSongs(songs, username) {
  const { results } = call("matcher_matchsongs", { songs, opts: { username } });
  return songs.map((_, i) => (results && results[i]) || null);
}

// ---- Users ------------------------------------------------------------------

function getUsers() {
  return call("users_getusers", {}).result || [];
}

// ---- KV store ---------------------------------------------------------------

function kvGet(key) {
  const resp = call("kvstore_get", { key });
  return resp.exists ? JSON.parse(base64ToUtf8(resp.value)) : null;
}

function kvSet(key, value) {
  call("kvstore_set", { key, value: utf8ToBase64(JSON.stringify(value)) });
}

function kvSetWithTtl(key, value, ttlSeconds) {
  call("kvstore_setwithttl", { key, value: utf8ToBase64(JSON.stringify(value)), ttlSeconds });
}

function kvDelete(key) {
  call("kvstore_delete", { key });
}

// ---- Scrobble retriever (Navidrome play history) ----------------------------

function firstScrobbleTimestamp(username) {
  const { result } = call("scrobbleretriever_getfirsttimestamp", { username });
  return result == null ? null : result;
}

/**
 * Iterates over all scrobbles in [from, to] (unix seconds, inclusive),
 * following the service's pagination. Calls onScrobble({ mediaFileId, submissionTime }).
 */
const MAX_SCROBBLE_PAGES = 2000; // 10 million plays; guards against a pagination loop

function forEachScrobble(username, from, to, onScrobble) {
  let options = { fromTimestamp: from, toTimestamp: to, descending: false, maxItems: 5000 };
  for (let page = 0; ; page++) {
    if (page >= MAX_SCROBBLE_PAGES) throw new Error("play history for " + username + " exceeds " + MAX_SCROBBLE_PAGES + " pages");
    const resp = call("scrobbleretriever_getscrobbles", { username, options });
    (resp.scrobbles || []).forEach(onScrobble);
    if (!resp.next) break;
    options = resp.next;
  }
}

module.exports = {
  httpSend,
  scheduleRecurring,
  scheduleOneTime,
  cancelSchedule,
  subsonic,
  matchSongs,
  getUsers,
  kvGet,
  kvSet,
  kvSetWithTtl,
  kvDelete,
  firstScrobbleTimestamp,
  forEachScrobble,
};
