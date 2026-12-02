const test = require("node:test");
const assert = require("node:assert");
const { withHost, fakeKv } = require("./helpers");

const quiet = (fn) => {
  const orig = { info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  console.info = console.warn = console.error = console.debug = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, orig);
  }
};

function makeHost(extra = {}) {
  const calls = { http: 0, subsonic: [], scrobbles: 0, recurring: [], oneTime: [] };
  const host = Object.assign(fakeKv(), {
    httpSend() {
      calls.http++;
      return { statusCode: 200, body: JSON.stringify({ playlists: [], payload: null }) };
    },
    subsonic(endpoint) {
      calls.subsonic.push(endpoint);
      return {};
    },
    forEachScrobble() {
      calls.scrobbles++;
    },
    firstScrobbleTimestamp: () => null,
    getUsers: () => [{ userName: "alice" }],
    cancelSchedule() {},
    scheduleRecurring: (id, cron) => calls.recurring.push([id, cron]),
    scheduleOneTime: (id) => calls.oneTime.push(id),
  }, extra);
  return { host, calls };
}

const NOW = Date.UTC(2026, 10, 5);
const settings = { playlistPrefix: "", minMatches: 1 };

test("the created-for run does nothing for users without ListenBrainz playlists", () => {
  const { host, calls } = makeHost();
  const user = { username: "alice", listenbrainzUser: "alice", topAllTime: true, onRepeat: true, libraryExploration: true, forgottenFavorites: true, yearlyWrapped: true };
  quiet(() => withHost(host, () => require("../src/jobs").runDaily([user], settings, NOW, "createdFor")));
  assert.strictEqual(calls.http, 0);
  assert.deepStrictEqual(calls.subsonic, []);
  assert.strictEqual(calls.scrobbles, 0);
});

test("the created-for run only checks ListenBrainz for users who turned those playlists on", () => {
  const { host, calls } = makeHost();
  const user = { username: "alice", listenbrainzUser: "alice", dailyJams: true, topAllTime: true, libraryExploration: true };
  quiet(() => withHost(host, () => require("../src/jobs").runDaily([user], settings, NOW, "createdFor")));
  assert.strictEqual(calls.http, 2); // account check + playlist list
  assert.deepStrictEqual(calls.subsonic, []); // no Navidrome-based generators
  assert.strictEqual(calls.scrobbles, 0);
});

test("the full run still includes every generator", () => {
  const { host, calls } = makeHost();
  const user = { username: "alice", listenbrainzUser: "alice", dailyJams: true, topAllTime: true, topAllTimeSource: "navidrome" };
  quiet(() => withHost(host, () => require("../src/jobs").runDaily([user], settings, NOW)));
  assert.ok(calls.http >= 2);
  assert.ok(calls.scrobbles > 0);
});

test("the plugin registers two schedules twelve hours apart and runs each with its own scope", () => {
  const { host, calls } = makeHost();
  const written = [];
  global.Config = { get: (k) => (k === "dailyRunTime" ? "03:15" : null) };
  global.Host = { outputString: (s) => written.push(s), inputString: () => global.__input };
  try {
    withHost(host, () => {
      const index = require("../src/index");
      quiet(() => index.nd_on_init());
      assert.deepStrictEqual(calls.recurring, [["lbp-daily", "15 3 * * *"], ["lbp-created-for", "15 15 * * *"]]);
      assert.deepStrictEqual(calls.oneTime, ["lbp-initial"]);

      // The second schedule only touches ListenBrainz ("alice" has the Navidrome defaults, so nothing).
      global.__input = JSON.stringify({ scheduleId: "lbp-created-for" });
      quiet(() => index.nd_scheduler_callback());
      assert.strictEqual(calls.http, 0);
      assert.strictEqual(calls.scrobbles, 0);

      // The first runs everything: with the defaults, Navidrome-based playlists read the play history.
      global.__input = JSON.stringify({ scheduleId: "lbp-daily" });
      quiet(() => index.nd_scheduler_callback());
      assert.ok(calls.scrobbles > 0);
    });
  } finally {
    delete global.Config;
    delete global.Host;
    delete global.__input;
  }
});

test("a time late in the day wraps around midnight", () => {
  const { shifted } = withHost(fakeKv(), () => require("../src/schedule"));
  assert.deepStrictEqual(shifted({ hour: 20, minute: 5 }, 12), { hour: 8, minute: 5 });
  assert.deepStrictEqual(shifted({ hour: 0, minute: 0 }, 12), { hour: 12, minute: 0 });
});
