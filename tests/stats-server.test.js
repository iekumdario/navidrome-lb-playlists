const test = require("node:test");
const assert = require("node:assert");
const { withHost, fakeKv } = require("./helpers");

const NOW = Date.UTC(2026, 10, 5);
const SERVER = "http://192.168.1.10:8060/1";
const LB = "https://api.listenbrainz.org/1";
const SPAN = { all_time: Date.UTC(2002, 0, 1), month: Date.UTC(2026, 9, 1), year: Date.UTC(2025, 0, 1) };

/** A host where `answer(url)` may return a status code to fail with; anything else gets a normal answer. */
function fakeHost(answer = () => 200) {
  const requests = []; // without those for earlier years, which wrapped-reports.test.js covers
  const playlists = [];
  return Object.assign(fakeKv(), {
    requests,
    playlists,
    httpSend({ url, headers }) {
      if (url.includes("/year-in-music/")) return { statusCode: 200, body: '{"payload":{"data":{}}}' };
      requests.push({ url, token: headers.Authorization });
      const statusCode = answer(url);
      if (statusCode instanceof Error) throw statusCode;
      if (statusCode !== 200) return { statusCode, body: "" };
      if (url.includes("/listen-count")) return { statusCode, body: '{"payload":{"count":1}}' };
      if (url.includes("createdfor")) return { statusCode, body: '{"playlists":[]}' };
      const range = /range=(\w+)/.exec(url)[1];
      const payload = { from_ts: SPAN[range] / 1000, to_ts: NOW / 1000, last_updated: NOW / 1000, recordings: [{ track_name: "T", artist_name: "A" }] };
      return { statusCode, body: JSON.stringify({ payload }) };
    },
    matchSongs: (songs) => songs.map(() => ({ id: "s1" })),
    subsonic(endpoint, user, params) {
      if (endpoint === "getPlaylists") return { playlists: { playlist: [] } };
      if (endpoint === "createPlaylist") {
        playlists.push(params.name);
        return { playlist: { id: "p" + playlists.length } };
      }
      return {};
    },
  });
}

const user = (extra) => ({
  username: "alice", listenbrainzUser: "al", listenbrainzToken: "LB-TOKEN", statsToken: "OWN-TOKEN",
  topAllTime: true, onRepeat: true, yearlyWrapped: true,
  topAllTimeSource: "listenbrainz", onRepeatSource: "listenbrainz", yearlyWrappedSource: "listenbrainz", ...extra,
});

function run(host, users, statsServer = SERVER, now = NOW) {
  const logs = [];
  const orig = { info: console.info, warn: console.warn, error: console.error };
  console.info = console.warn = console.error = (...a) => logs.push(a.join(" "));
  try {
    withHost(host, () => require("../src/jobs").runDaily(users, { playlistPrefix: "", minMatches: 1, statsServer }, now));
  } finally {
    Object.assign(console, orig);
  }
  return logs.join("\n");
}

const ALL = ["Top 100 All Time", "On Repeat", "2025 Wrapped"];

test("without a stats server, everything goes to ListenBrainz with its own token", () => {
  const host = fakeHost();
  run(host, [user({ dailyJams: true })], "");
  assert.strictEqual(host.requests.length, 5); // user check, playlist list, three stats
  for (const r of host.requests) assert.ok(r.url.startsWith(LB) && r.token === "Token LB-TOKEN", JSON.stringify(r));
  assert.deepStrictEqual(host.playlists.sort(), [...ALL].sort());
  assert.strictEqual(host.kvGet("state:alice:onRepeat").source, "listenbrainz"); // same as before, so an update rebuilds nothing
});

test("with a stats server, only stats go there, and each token only to its own server", () => {
  const host = fakeHost();
  run(host, [user({ dailyJams: true })]);
  const own = host.requests.filter((r) => r.url.startsWith(SERVER));
  const lb = host.requests.filter((r) => r.url.startsWith(LB));
  assert.strictEqual(own.length + lb.length, host.requests.length);
  assert.strictEqual(own.length, 4); // user check, three stats
  assert.ok(own.every((r) => r.token === "Token OWN-TOKEN" && !r.url.includes("createdfor")));
  assert.deepStrictEqual(lb.map((r) => r.url.split("/").pop()), ["listen-count", "createdfor?count=100"]);
  assert.ok(lb.every((r) => r.token === "Token LB-TOKEN"));
  assert.deepStrictEqual(host.playlists.sort(), [...ALL].sort());
});

test("a ListenBrainz token is not sent to a stats server that has none", () => {
  const host = fakeHost();
  run(host, [user({ statsToken: undefined })]);
  assert.ok(host.requests.length && host.requests.every((r) => r.token === undefined));
});

test("playlists built from Navidrome data don't use the stats server", () => {
  const host = fakeHost();
  Object.assign(host, { forEachScrobble() {}, firstScrobbleTimestamp: () => null });
  run(host, [user({ topAllTimeSource: "navidrome", onRepeatSource: "navidrome", yearlyWrappedSource: "navidrome" })]);
  assert.deepStrictEqual(host.requests, []);
});

test("a user missing on one server doesn't turn off the other", () => {
  let host = fakeHost((url) => (url.startsWith(LB) ? 404 : 200));
  run(host, [user({ dailyJams: true })]);
  assert.strictEqual(host.playlists.length, 3);

  host = fakeHost((url) => (url.startsWith(SERVER) ? 404 : 200));
  const logs = run(host, [user({ dailyJams: true })]);
  assert.ok(logs.includes("not found on the stats server"), logs);
  assert.ok(host.requests.some((r) => r.url.includes("createdfor")));
  assert.strictEqual(host.playlists.length, 0);
  assert.strictEqual(host.requests.filter((r) => r.url.startsWith(SERVER)).length, 1); // one check per run
  assert.strictEqual(host.kvGet("lb-missing:alice"), null); // not remembered, so the next run asks again
});

test("a stats server that is down, refused or not ready leaves playlists alone and is tried again", () => {
  for (const problem of [503, 401, new Error("host is not allowed")]) {
    let failing = true;
    const host = fakeHost(() => (failing ? problem : 200));
    run(host, [user()]);
    assert.strictEqual(host.requests.length, 1);
    assert.strictEqual(host.playlists.length, 0);
    failing = false;
    run(host, [user()]);
    assert.strictEqual(host.playlists.length, 3);
  }
  const host = fakeHost((url) => (url.includes("/stats/") ? 204 : 200));
  const logs = run(host, [user()]);
  assert.ok(logs.includes("Stats server hasn't calculated"), logs);
  assert.strictEqual(host.playlists.length, 0);
});

test("changing the address rebuilds the playlists once", () => {
  const host = fakeHost();
  const stats = () => host.requests.filter((r) => r.url.includes("/stats/")).length;
  run(host, [user()], "");
  run(host, [user()], "");
  assert.strictEqual(stats(), 3);
  run(host, [user()]);
  run(host, [user()]);
  assert.strictEqual(stats(), 6);
  run(host, [user()], "");
  assert.strictEqual(stats(), 9);
});

test("the address can be written in several ways", () => {
  const read = (value) => {
    global.Config = { get: (k) => (k === "statsServer" ? value : null) };
    try {
      return withHost({}, () => require("../src/config").getSettings().statsServer);
    } finally {
      delete global.Config;
    }
  };
  for (const v of ["192.168.1.10:8060", "http://192.168.1.10:8060", " http://192.168.1.10:8060/ ", SERVER, SERVER + "/"]) assert.strictEqual(read(v), SERVER, v);
  assert.strictEqual(read("https://10.0.0.2/stats"), "https://10.0.0.2/stats/1");
  for (const v of [null, undefined, "", "  ", "/"]) assert.strictEqual(read(v), "", String(v));
});

test("the manifest allows ListenBrainz and home network ranges, and nothing wider", () => {
  const { permissions, config } = require("../manifest.json");
  assert.deepStrictEqual(permissions.http.requiredHosts, ["api.listenbrainz.org", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]);
  assert.ok(config.schema.properties.statsServer && config.schema.properties.users.items.properties.statsToken);
});
