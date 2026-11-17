const test = require("node:test");
const assert = require("node:assert");
const { withHost } = require("./helpers");

const NOW = Date.UTC(2026, 10, 10);
const NOW_S = NOW / 1000;
const DAY = 86400;
const daysAgo = (d) => new Date(NOW - d * DAY * 1000).toISOString();
const STAR = "2025-01-01T00:00:00Z";

/** `plays`: [songId, daysAgo] pairs for the play history. */
function run(songs, plays = []) {
  const calls = [];
  const host = {
    subsonic(endpoint) {
      calls.push(endpoint);
      return { starred2: { song: songs } };
    },
    forEachScrobble(user, from, to, cb) {
      calls.push("scrobbles");
      for (const [id, d] of plays) {
        const t = NOW_S - d * DAY;
        if ((from == null || t >= from) && (to == null || t <= to)) cb({ mediaFileId: id, submissionTime: t });
      }
    },
  };
  const ids = withHost(host, () => require("../src/favorites").forgottenFavorites("u", NOW));
  return { ids, calls };
}

const many = (n, prefix, extra) => Array.from({ length: n }, (_, i) => ({ id: prefix + i, starred: STAR, ...extra(i) }));

test("keeps favorites not played in over 90 days, and never-played ones", () => {
  const { ids } = run([
    { id: "old", starred: STAR, played: daysAgo(120) },
    { id: "recent", starred: STAR, played: daysAgo(10) },
    { id: "edge", starred: STAR, played: daysAgo(89) },
    { id: "never", starred: STAR },
    { id: "notStarred", played: daysAgo(200) },
  ]);
  assert.deepStrictEqual(ids.sort(), ["never", "old"]);
});

test("caps the playlist at 50 songs and skips play history when favorites are enough", () => {
  const { ids, calls } = run(many(120, "s", (i) => ({ played: daysAgo(100 + i) })));
  assert.strictEqual(ids.length, 50);
  assert.strictEqual(new Set(ids).size, 50);
  assert.deepStrictEqual(calls, ["getStarred2"]);
});

test("fills up with the most played songs not played in 90 days", () => {
  const plays = [
    ["a", 200], ["a", 150], ["a", 100], // 3 old plays
    ["b", 300], ["b", 120], // 2 old plays
    ["c", 400], ["c", 300], ["c", 200], ["c", 10], // played recently: excluded
    ["d", 365], // 1 old play
    ["fav", 200], ["fav", 150], // a favorite, already in the list
    ["recentFav", 200], ["recentFav", 5], // a favorite played recently: excluded
  ];
  const { ids } = run(
    [
      { id: "fav", starred: STAR, played: daysAgo(150) },
      { id: "recentFav", starred: STAR, played: daysAgo(5) },
    ],
    plays
  );
  assert.deepStrictEqual(ids, ["fav", "a", "b", "d"]);
});

test("returns nothing for a user with no favorites and no plays", () => {
  const host = { subsonic: () => ({ starred2: {} }), forEachScrobble: () => {} };
  const ids = withHost(host, () => require("../src/favorites").forgottenFavorites("u", NOW));
  assert.deepStrictEqual(ids, []);
});
