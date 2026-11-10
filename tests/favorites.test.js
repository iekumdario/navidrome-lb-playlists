const test = require("node:test");
const assert = require("node:assert");
const { withHost } = require("./helpers");

const NOW = Date.UTC(2026, 10, 10);
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();
const STAR = "2025-01-01T00:00:00Z";

function run(songs) {
  const calls = [];
  const host = {
    subsonic(endpoint, user, p) {
      calls.push(endpoint);
      return { starred2: { song: songs } };
    },
  };
  const ids = withHost(host, () => require("../src/favorites").forgottenFavorites("u", NOW));
  return { ids, calls };
}

test("keeps favorites not played in over 90 days, and never-played ones", () => {
  const { ids, calls } = run([
    { id: "old", starred: STAR, played: daysAgo(120) },
    { id: "recent", starred: STAR, played: daysAgo(10) },
    { id: "edge", starred: STAR, played: daysAgo(89) },
    { id: "never", starred: STAR },
    { id: "notStarred", played: daysAgo(200) },
  ]);
  assert.deepStrictEqual(ids.sort(), ["never", "old"]);
  assert.deepStrictEqual(calls, ["getStarred2"]);
});

test("caps the playlist at 50 songs", () => {
  const songs = Array.from({ length: 120 }, (_, i) => ({ id: "s" + i, starred: STAR, played: daysAgo(100 + i) }));
  const { ids } = run(songs);
  assert.strictEqual(ids.length, 50);
  assert.strictEqual(new Set(ids).size, 50);
});

test("handles a user with no favorites", () => {
  const host = { subsonic: () => ({ starred2: {} }) };
  const ids = withHost(host, () => require("../src/favorites").forgottenFavorites("u", NOW));
  assert.deepStrictEqual(ids, []);
});
