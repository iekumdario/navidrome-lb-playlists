const test = require("node:test");
const assert = require("node:assert");
const { withHost } = require("./helpers");

function userConfigs(overrides) {
  global.Config = { get: (k) => (k === "users" ? JSON.stringify(overrides) : null) };
  const host = { getUsers: () => [{ userName: "a" }, { userName: "b" }] };
  try {
    return withHost(host, () => require("../src/config").getUserConfigs());
  } finally {
    delete global.Config;
  }
}

test("per-playlist sources fall back to statsSource", () => {
  const [a, b] = userConfigs([
    { username: "a", statsSource: "listenbrainz", yearlyWrappedSource: "navidrome" },
    { username: "b", onRepeatSource: "listenbrainz", topAllTimeSource: "" },
  ]);
  assert.deepStrictEqual([a.topAllTimeSource, a.yearlyWrappedSource, a.onRepeatSource], ["listenbrainz", "navidrome", "listenbrainz"]);
  assert.deepStrictEqual([b.topAllTimeSource, b.yearlyWrappedSource, b.onRepeatSource], ["navidrome", "navidrome", "listenbrainz"]);
});

test("users without overrides get Navidrome for everything", () => {
  const [a] = userConfigs([]);
  assert.deepStrictEqual([a.topAllTimeSource, a.yearlyWrappedSource, a.onRepeatSource], ["navidrome", "navidrome", "navidrome"]);
});

test("an invalid source value falls back to the default", () => {
  const [a] = userConfigs([{ username: "a", onRepeatSource: "spotify" }]);
  assert.strictEqual(a.onRepeatSource, "navidrome");
});

test("ListenBrainz-only playlists are off unless an override turns them on", () => {
  const [a, b] = userConfigs([{ username: "b", dailyJams: true }]);
  assert.deepStrictEqual([a.dailyJams, a.weeklyJams, a.weeklyExploration], [false, false, false]);
  assert.deepStrictEqual([b.dailyJams, b.weeklyJams, b.weeklyExploration], [true, false, false]);
});

test("with the defaults, a daily run makes no ListenBrainz requests", () => {
  const { fakeKv } = require("./helpers");
  const [user] = userConfigs([]);
  let requests = 0;
  const host = Object.assign(fakeKv(), {
    httpSend() {
      requests++;
      return { statusCode: 200, body: "{}" };
    },
    subsonic: () => ({}),
    forEachScrobble: () => {},
    firstScrobbleTimestamp: () => null,
  });
  const orig = { info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  console.info = console.warn = console.error = console.debug = () => {};
  try {
    withHost(host, () => require("../src/jobs").runDaily([user], { playlistPrefix: "", minMatches: 1 }, Date.UTC(2026, 10, 5)));
  } finally {
    Object.assign(console, orig);
  }
  assert.strictEqual(requests, 0);
});
