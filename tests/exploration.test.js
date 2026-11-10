const test = require("node:test");
const assert = require("node:assert");
const { withHost } = require("./helpers");

// 60 artists with 2 albums each; every 3rd song is played, one in six is under a minute.
const ARTISTS = Array.from({ length: 60 }, (_, i) => ({ id: "ar" + i, artist: "A" + i }));
const songsOf = (album) =>
  Array.from({ length: 6 }, (_, n) => ({ id: album + "_s" + n, duration: n === 1 ? 30 : 200, ...(n % 3 === 0 ? { playCount: 4 } : {}) }));

function fakeSubsonic({ albumLists = true, genreSongs } = {}) {
  const calls = [];
  const host = {
    subsonic(endpoint, user, p) {
      calls.push([endpoint, p]);
      if (endpoint === "getAlbumList2") {
        if (!albumLists) return { albumList2: {} };
        const page = ARTISTS.slice(p.offset, p.offset + p.size);
        return { albumList2: { album: page.map((a, i) => ({ id: "x" + i, artistId: a.id, artist: a.artist, genres: [{ name: "g" + ((p.offset + i) % 6) }] })) } };
      }
      if (endpoint === "getArtist") return { artist: { album: [{ id: p.id + "_a" }, { id: p.id + "_b" }] } };
      if (endpoint === "getAlbum") return { album: { song: songsOf(p.id) } };
      if (endpoint === "getRandomSongs") {
        const songs = genreSongs || Array.from({ length: 30 }, (_, n) => ({ id: "r" + p.genre + "_" + n, duration: n % 4 === 0 ? 20 : 240, ...(n % 5 === 0 ? { playCount: 1 } : {}) }));
        return { randomSongs: { song: songs } };
      }
      throw new Error("unexpected " + endpoint);
    },
  };
  return { host, calls };
}

const pick = (host) => withHost(host, () => require("../src/exploration").pickSongs("u"));

test("picks 25 unique unplayed songs over a minute, about half from artists", () => {
  const { host } = fakeSubsonic();
  const ids = pick(host);
  assert.strictEqual(ids.length, 25);
  assert.strictEqual(new Set(ids).size, 25);
  assert.strictEqual(ids.filter((i) => i.startsWith("r")).length, 12);
  for (const id of ids) {
    const m = /_s(\d)$/.exec(id);
    if (m) assert.ok(!["0", "1", "3"].includes(m[1]), "played or short artist song " + id);
    else {
      const n = +id.split("_")[1];
      assert.ok(n % 5 !== 0 && n % 4 !== 0, "played or short genre song " + id);
    }
  }
});

test("tops up from artists when the genres have nothing unplayed", () => {
  const { host } = fakeSubsonic({ genreSongs: [{ id: "p", duration: 200, playCount: 3 }] });
  assert.strictEqual(pick(host).length, 25);
});

test("returns null for a user with no play history", () => {
  const { host } = fakeSubsonic({ albumLists: false });
  assert.strictEqual(pick(host), null);
});

test("requests small pages", () => {
  const { host, calls } = fakeSubsonic();
  pick(host);
  for (const [endpoint, p] of calls) {
    if (endpoint === "getAlbumList2") assert.ok(p.size <= 100);
    if (endpoint === "getRandomSongs") assert.ok(p.size <= 40);
  }
});

test("opens unplayed albums first and at most two albums per artist", () => {
  const { host, calls } = fakeSubsonic();
  const base = host.subsonic;
  host.subsonic = (endpoint, user, p) => {
    if (endpoint === "getArtist") {
      calls.push([endpoint, p]);
      return { artist: { album: [{ id: p.id + "_p1", playCount: 9 }, { id: p.id + "_u" }, { id: p.id + "_p2", played: "2026-01-01" }, { id: p.id + "_p3", playCount: 2 }] } };
    }
    return base(endpoint, user, p);
  };
  pick(host);
  const byArtist = new Map();
  let current;
  for (const [endpoint, p] of calls) {
    if (endpoint === "getArtist") byArtist.set((current = p.id), []);
    if (endpoint === "getAlbum") byArtist.get(current).push(p.id);
  }
  assert.strictEqual(byArtist.size, 10);
  for (const [artist, albums] of byArtist) {
    assert.ok(albums.length >= 1 && albums.length <= 2, artist + " opened " + albums.length);
    assert.strictEqual(albums[0], artist + "_u");
  }
});

test("leaves out favorited songs", () => {
  const { host } = fakeSubsonic();
  const base = host.subsonic;
  host.subsonic = (endpoint, user, p) => {
    const resp = base(endpoint, user, p);
    // Star every unplayed song with an even index, on albums and in genres alike.
    const songs = (resp.album && resp.album.song) || (resp.randomSongs && resp.randomSongs.song) || [];
    songs.forEach((s, n) => n % 2 === 0 && (s.starred = "2026-01-01T00:00:00Z"));
    return resp;
  };
  const ids = pick(host);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.ok(+id.split("_").pop().replace("s", "") % 2 === 1, "favorite picked: " + id);
});
