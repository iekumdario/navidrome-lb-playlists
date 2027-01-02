const test = require("node:test");
const assert = require("node:assert");
const { withHost, fakeKv } = require("./helpers");

const LB = "https://api.listenbrainz.org/1";
const SERVER = "http://192.168.1.10:8060/1";
const NOV = Date.UTC(2026, 10, 5);
const DEC = Date.UTC(2026, 11, 5);
const song = (n) => ({ track_name: "S" + n, artist_name: "A", release_name: null, recording_mbid: null });

/** `reports` maps a year to its songs, or to a status code. Other years have an empty report. */
function setup(reports, { statsServer = "", minMatches = 1 } = {}) {
  const asked = [];
  const written = {};
  const logs = [];
  const host = Object.assign(fakeKv(), {
    httpSend({ url, headers }) {
      if (url.includes("/listen-count")) return { statusCode: 200, body: "{}" };
      const year = Number((/\/year-in-music\/(\d+)$/.exec(url) || [])[1]);
      if (!year) return { statusCode: 204, body: "" }; // last year's stats aren't ready
      asked.push(year);
      host.last = { url, token: headers.Authorization };
      const r = reports[year];
      if (typeof r === "number") return { statusCode: r, body: "" };
      return { statusCode: 200, body: JSON.stringify({ payload: { data: r ? { top_recordings: r } : {} } }) };
    },
    matchSongs: (songs) => songs.map((s) => ({ id: s.name })),
    subsonic(endpoint, user, params) {
      if (endpoint === "getPlaylists") return { playlists: { playlist: [] } };
      if (endpoint !== "createPlaylist") return {};
      written[params.name] = params.songId;
      return { playlist: { id: "id-" + params.name } };
    },
  });
  const user = { username: "alice", listenbrainzUser: "al", listenbrainzToken: "LB-TOKEN", statsToken: "OWN-TOKEN", yearlyWrapped: true, yearlyWrappedSource: "listenbrainz" };
  const call = (fn) => {
    const orig = { info: console.info, warn: console.warn, error: console.error };
    console.info = console.warn = console.error = (...a) => logs.push(a.join(" "));
    try {
      asked.length = 0;
      withHost(host, () => fn(require("../src/jobs")));
      return [...asked];
    } finally {
      Object.assign(console, orig);
    }
  };
  const settings = { playlistPrefix: "", minMatches, statsServer };
  return { host, user, written, logs, settings, run: (now = NOV) => call((j) => j.runDaily([user], settings, now)), reload: () => call((j) => j.resetBackfill([user])) };
}

const years = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => from - i);

test("ListenBrainz is asked for five earlier years per run, until all are done", () => {
  const t = setup({ 2023: [song(1), song(2)], 2010: [song(3)] });
  assert.deepStrictEqual(t.run(), years(2024, 2020));
  assert.deepStrictEqual(t.host.last, { url: LB + "/stats/user/al/year-in-music/2020", token: "Token LB-TOKEN" });
  assert.deepStrictEqual([t.run(), t.run(), t.run()], [years(2019, 2015), years(2014, 2010), years(2009, 2005)]);
  assert.deepStrictEqual([t.run(), t.run()], [years(2004, 2002), []]);
  assert.deepStrictEqual(Object.keys(t.written), ["2023 Wrapped", "2010 Wrapped"]);
  assert.strictEqual(t.written["2023 Wrapped"].length, 2);
  t.reload(); // the plugin is loaded again, e.g. Navidrome restarted
  assert.deepStrictEqual(t.run(), []);
  assert.deepStrictEqual(t.run(DEC), []);
});

test("a custom server is asked for all years at once, and again after a reload", () => {
  const reports = { 2023: [song(1)] };
  const t = setup(reports, { statsServer: SERVER });
  assert.deepStrictEqual(t.run(), years(2024, 2002));
  assert.deepStrictEqual(t.host.last, { url: SERVER + "/stats/user/al/year-in-music/2002", token: "Token OWN-TOKEN" });
  assert.deepStrictEqual(t.run(), []);
  reports[2012] = [song(2)]; // older listens were imported
  t.reload();
  assert.deepStrictEqual(t.run(), years(2024, 2002).filter((y) => y !== 2023));
  assert.deepStrictEqual(Object.keys(t.written), ["2023 Wrapped", "2012 Wrapped"]);
});

test("a missing report doesn't stop the other years, and is tried again the next month", () => {
  for (const [status, again] of [[404, [2024]], [204, []]]) {
    const t = setup({ 2024: status, 2022: [song(1)] }, { statsServer: SERVER });
    assert.strictEqual(t.run().length, 23);
    assert.deepStrictEqual(Object.keys(t.written), ["2022 Wrapped"]);
    assert.deepStrictEqual(t.run(), []);
    assert.deepStrictEqual(t.run(DEC), again, String(status));
  }
});

test("after a failure, the next run goes on from that year", () => {
  for (const status of [500, 429]) {
    const reports = { 2024: [song(1)], 2022: status, 2021: [song(2)] };
    const t = setup(reports);
    assert.deepStrictEqual(t.run(), years(2024, 2022));
    assert.ok(t.logs.some((l) => l.includes("HTTP " + status)));
    delete reports[2022];
    assert.deepStrictEqual(t.run(), years(2022, 2018));
    assert.deepStrictEqual(Object.keys(t.written), ["2024 Wrapped", "2021 Wrapped"]);
  }
});

test("a year with too few songs in the library waits for the next month", () => {
  const reports = { 2024: [song(1)] };
  const t = setup(reports, { statsServer: SERVER, minMatches: 2 });
  t.run();
  assert.deepStrictEqual([t.written, t.run()], [{}, []]);
  reports[2024].push(song(2));
  assert.deepStrictEqual(t.run(DEC), [2024]);
  assert.deepStrictEqual(Object.keys(t.written), ["2024 Wrapped"]);
});

test("years that have a playlist are left alone, and playlists have at most 100 songs", () => {
  const t = setup({ 2024: [song(0)], 2023: Array.from({ length: 200 }, (_, i) => song(i)) }, { statsServer: SERVER });
  t.host.kvSet("playlist:alice:wrapped:2024", { id: "x" });
  assert.ok(!t.run().includes(2024));
  assert.deepStrictEqual(Object.keys(t.written), ["2023 Wrapped"]);
  assert.strictEqual(t.written["2023 Wrapped"].length, 100);
});

test("another user name or server starts over", () => {
  const t = setup({}, { statsServer: SERVER });
  t.run();
  t.user.listenbrainzUser = "other";
  assert.strictEqual(t.run().length, 23);
  t.settings.statsServer = "";
  assert.strictEqual(t.run().length, 5);
});

// ---- Changing the source of Wrapped ----

/** Wrapped of 2022 and 2023 made from Navidrome, then the source changes to a custom server. */
function switched(reports, options) {
  const t = setup(reports, { statsServer: SERVER, ...options });
  const plays = { 2022: 3, 2023: 3 };
  t.plays = plays;
  t.host.firstScrobbleTimestamp = () => Date.UTC(2022, 3, 1) / 1000;
  t.host.forEachScrobble = (user, from, to, cb) => {
    const year = new Date(from * 1000).getUTCFullYear();
    for (let i = 0; i < (plays[year] || 0); i++) cb({ mediaFileId: "nd" + year + "_" + i });
  };
  const existing = (t.existing = new Map());
  t.host.subsonic = (endpoint, user, params) => {
    if (endpoint === "getPlaylists") return { playlists: { playlist: [...existing.keys()].map((id) => ({ id, owner: "Alice" })) } };
    if (endpoint !== "createPlaylist") return {};
    const id = params.playlistId || "id-" + params.name;
    t.created = (t.created || 0) + (params.playlistId ? 0 : 1);
    existing.set(id, params.songId);
    return { playlist: { id } };
  };
  t.user.yearlyWrappedSource = "navidrome";
  t.run();
  assert.deepStrictEqual([...existing.keys()].sort(), ["id-2022 Wrapped", "id-2023 Wrapped"]);
  t.created = 0;
  t.user.yearlyWrappedSource = "listenbrainz";
  return t;
}

test("changing the source makes earlier years again, once, in the same playlists", () => {
  const t = switched({ 2024: [song(0)], 2023: [song(1)], 2022: [song(2)] });
  t.run();
  assert.deepStrictEqual(Object.fromEntries(t.existing), { "id-2022 Wrapped": ["S2"], "id-2023 Wrapped": ["S1"], "id-2024 Wrapped": ["S0"] });
  assert.strictEqual(t.created, 1); // only 2024 is new
  assert.deepStrictEqual(t.run(), []);

  t.user.yearlyWrappedSource = "navidrome";
  t.run();
  assert.strictEqual(t.existing.get("id-2022 Wrapped").length, 3);
  assert.deepStrictEqual(t.existing.get("id-2024 Wrapped"), ["S0"]); // no plays in Navidrome: kept
});

test("a year the new source has too little for keeps its playlist", () => {
  const t = switched({ 2023: [song(1)], 2022: [] }, { minMatches: 2 });
  t.run();
  assert.deepStrictEqual([...t.existing.values()].map((ids) => ids.length), [3, 3]);
  t.run();
  t.run(DEC); // 2023 is tried again
  assert.deepStrictEqual([...t.existing.values()].map((ids) => ids.length), [3, 3]);
});

test("a playlist the user deleted stays deleted", () => {
  const t = switched({ 2023: [song(1)], 2022: [song(2)] });
  t.existing.delete("id-2022 Wrapped");
  assert.ok(!t.run().includes(2022));
  t.reload();
  t.run();
  assert.deepStrictEqual(Object.fromEntries(t.existing), { "id-2023 Wrapped": ["S1"] });
});

test("a change to ListenBrainz is spread over several runs, and goes on after a failure", () => {
  const reports = { 2023: [song(1)], 2022: 500 };
  const t = switched(reports, { statsServer: "" });
  assert.deepStrictEqual(t.run(), [2024, 2023, 2022]);
  assert.strictEqual(t.existing.get("id-2022 Wrapped").length, 3);
  reports[2022] = [song(2)];
  assert.deepStrictEqual(t.run(), years(2022, 2018));
  assert.deepStrictEqual(t.existing.get("id-2022 Wrapped"), ["S2"]);
});

test("changing the stats server makes earlier years again", () => {
  const reports = { 2023: [song(1)], 2022: [song(2)] };
  const t = switched(reports);
  t.run();
  reports[2023] = [song(7)];
  t.settings.statsServer = "http://192.168.1.11:8060/1";
  t.run();
  assert.deepStrictEqual(t.existing.get("id-2023 Wrapped"), ["S7"]);
});

test("updating the plugin doesn't replace playlists, as their source wasn't remembered yet", () => {
  const t = switched({ 2023: [song(1)], 2022: [song(2)] });
  t.host.kvDelete("state:alice:wrappedRebuild");
  t.run();
  assert.deepStrictEqual([...t.existing.values()].map((ids) => ids.length), [3, 3]);
});
