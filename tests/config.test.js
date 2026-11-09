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
