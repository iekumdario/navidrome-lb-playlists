const test = require("node:test");
const assert = require("node:assert");
const { withHost, fakeKv } = require("./helpers");

// Plays per year: a gap in 2024, nothing before 2021 (first play in 2021).
const PLAYS = { 2021: 3, 2022: 2, 2023: 1, 2025: 5 };

function setup() {
  const kv = fakeKv();
  const written = [];
  const host = Object.assign(kv, {
    firstScrobbleTimestamp: () => Date.UTC(2021, 3, 1) / 1000,
    forEachScrobble(user, from, to, onScrobble) {
      const year = new Date(from * 1000).getUTCFullYear();
      for (let i = 0; i < (PLAYS[year] || 0); i++) onScrobble({ mediaFileId: "s" + year + "_" + i });
    },
    subsonic(endpoint, user, params) {
      if (endpoint === "getPlaylists") return { playlists: { playlist: [] } };
      if (endpoint === "createPlaylist") {
        written.push(params.name);
        return { playlist: { id: "id-" + params.name } };
      }
      return {};
    },
  });
  const user = { username: "alice", listenbrainzUser: "alice", yearlyWrapped: true, yearlyWrappedSource: "navidrome", statsSource: "navidrome" };
  return { host, written, user };
}

const settings = { playlistPrefix: "", minMatches: 1 };
const NOW = Date.UTC(2026, 10, 5);

test("first run builds last year and every earlier year with plays, skipping gaps", () => {
  const { host, written, user } = setup();
  withHost(host, () => require("../src/jobs").runDaily([user], settings, NOW));
  assert.deepStrictEqual(written.sort(), ["2021 Wrapped", "2022 Wrapped", "2023 Wrapped", "2025 Wrapped"]);
});

test("a second run writes nothing", () => {
  const { host, written, user } = setup();
  withHost(host, () => {
    const { runDaily } = require("../src/jobs");
    runDaily([user], settings, NOW);
    written.length = 0;
    runDaily([user], settings, NOW);
  });
  assert.deepStrictEqual(written, []);
});

test("after resetBackfill, only deleted playlists are rebuilt", () => {
  const { host, written, user } = setup();
  withHost(host, () => {
    const { runDaily, resetBackfill } = require("../src/jobs");
    runDaily([user], settings, NOW);
    written.length = 0;
    host.kvDelete("playlist:alice:wrapped:2022"); // user lost this one
    resetBackfill([user]);
    runDaily([user], settings, NOW);
  });
  assert.deepStrictEqual(written, ["2022 Wrapped"]);
});

test("ListenBrainz-sourced Wrapped doesn't use Navidrome's history", () => {
  const { host, written, user } = setup();
  user.yearlyWrappedSource = "listenbrainz";
  // Account exists; stats aren't calculated yet (204), so nothing can be written.
  host.httpSend = ({ url }) => ({ statusCode: url.includes("/stats/") ? 204 : 200, headers: {}, body: "{}" });
  user.listenbrainzUser = "alice";
  withHost(host, () => require("../src/jobs").runDaily([user], settings, NOW));
  assert.deepStrictEqual(written, []);
  assert.strictEqual(host.kvGet("playlist:alice:wrapped:2022"), null);
});
