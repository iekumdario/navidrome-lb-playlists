const test = require("node:test");
const assert = require("node:assert");
const { withHost, fakeKv } = require("./helpers");

/** Captures console.error/warn output while `fn` runs. */
function captureLogs(fn) {
  const lines = [];
  const orig = { error: console.error, warn: console.warn };
  console.error = console.warn = (...a) => lines.push(a.join(" "));
  try {
    fn();
  } finally {
    Object.assign(console, orig);
  }
  return lines.join("\n");
}

test("an invalid users config is not echoed to the log (it can hold tokens)", () => {
  for (const raw of ['[{"username":"a","listenbrainzToken":"SECRET-TOKEN"', '{"listenbrainzToken":"SECRET-TOKEN"}']) {
    global.Config = { get: (k) => (k === "users" ? raw : null) };
    try {
      const logs = captureLogs(() => withHost({ getUsers: () => [{ userName: "a" }] }, () => require("../src/config").getUserConfigs()));
      assert.ok(logs.includes("Invalid 'users' config"), logs);
      assert.ok(!logs.includes("SECRET-TOKEN"), logs);
    } finally {
      delete global.Config;
    }
  }
});

function upsert(owner) {
  const kv = fakeKv();
  kv.kvSet("playlist:alice:k", { id: "pl1" });
  const calls = [];
  const host = Object.assign(kv, {
    subsonic(endpoint, user, params) {
      calls.push([endpoint, params]);
      if (endpoint === "getPlaylists") return { playlists: { playlist: [{ id: "pl1", owner }] } };
      if (endpoint === "createPlaylist") return { playlist: { id: params.playlistId || "new" } };
      return {};
    },
  });
  withHost(host, () => require("../src/navidrome").upsertPlaylist("alice", "k", "Name", ["s1"], ""));
  return calls.find(([e]) => e === "createPlaylist")[1];
}

test("a remembered playlist is reused only when the user owns it", () => {
  assert.strictEqual(upsert("alice").playlistId, "pl1");
  const other = upsert("bob"); // e.g. bob's public playlist with that ID
  assert.strictEqual(other.playlistId, undefined);
  assert.strictEqual(other.name, "Name");
});

test("ListenBrainz playlist titles are cleaned before they reach Navidrome", () => {
  const body = JSON.stringify({
    playlists: [
      { playlist: { identifier: "https://listenbrainz.org/playlist/11111111-1111-1111-1111-111111111111", title: "Weekly\u0000Jams\n" + "x".repeat(500) } },
      { notAPlaylist: true },
      null,
    ],
  });
  const host = { httpSend: () => ({ statusCode: 200, body }) };
  const lists = withHost(host, () => require("../src/listenbrainz").listCreatedForPlaylists("u"));
  assert.strictEqual(lists.length, 1);
  assert.ok(lists[0].title.startsWith("Weekly Jams "));
  assert.ok(lists[0].title.length <= 200);
  assert.ok(!/[\u0000-\u001f]/.test(lists[0].title));
});

test("a failing ListenBrainz account check is tried once per run, not once per playlist", () => {
  let requests = 0;
  const host = Object.assign(fakeKv(), {
    httpSend() {
      requests++;
      return { statusCode: 503, body: "down" };
    },
  });
  const user = { username: "alice", listenbrainzUser: "alice", dailyJams: true, weeklyJams: true, weeklyExploration: true };
  captureLogs(() => withHost(host, () => require("../src/jobs").runDaily([user], { playlistPrefix: "", minMatches: 1 }, Date.UTC(2026, 10, 5))));
  assert.strictEqual(requests, 1);
});

test("scrobble pagination stops if the host keeps returning a next page", () => {
  let pages = 0;
  global.Host = {
    getFunctions: () => ({
      scrobbleretriever_getscrobbles: () => {
        pages++;
        return 0;
      },
    }),
  };
  global.Memory = {
    fromString: () => ({ offset: 0, free() {} }),
    find: () => ({ readString: () => JSON.stringify({ scrobbles: [], next: { fromTimestamp: 1 } }), free() {} }),
  };
  try {
    delete require.cache[require.resolve("../src/host")];
    const { forEachScrobble } = require("../src/host");
    assert.throws(() => forEachScrobble("u", 0, 1, () => {}), /exceeds/);
    assert.strictEqual(pages, 2000);
  } finally {
    delete global.Host;
    delete global.Memory;
    delete require.cache[require.resolve("../src/host")];
  }
});
