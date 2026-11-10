// "Library Exploration": unplayed songs close to what the user already listens to.
//
// Taste profile = the user's most played artists and their genres (from Navidrome, via the
// Subsonic API). Each run samples some of them and picks songs the user has never played
// and hasn't marked as a favorite, half from the sampled artists and half from the sampled genres.

const host = require("./host");

const TOP_ARTISTS = 50; // size of the taste profile
const PICK_ARTISTS = 10; // artists sampled per run
const PICK_GENRES = 10; // genres sampled per run
const TARGET = 25; // songs in the playlist
const ARTIST_SHARE = 13; // roughly half of TARGET comes from artists, the rest from genres
const MIN_SECONDS = 60; // skips intros, skits and hidden tracks
const MAX_ALBUMS_PER_ARTIST = 2; // albums opened per sampled artist, at most
const ENOUGH_PER_ARTIST = 5; // stop opening albums once an artist has this many candidates
const GENRE_FETCH = 40; // random songs requested per sampled genre
// Kept small on purpose: every response is parsed inside the plugin's limited memory.
const ALBUM_PAGE = 100;
const MAX_ALBUM_PAGES = 10;

/** Subsonic call with a debug line first, so a crash in the runtime shows which call it was. */
function call(endpoint, username, params) {
  console.debug("Library Exploration: " + endpoint + " " + JSON.stringify(params));
  return host.subsonic(endpoint, username, params);
}

const asArray = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);

function shuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const sample = (list, n, rng) => shuffle(list, rng).slice(0, n);

/**
 * Unplayed, not a favorite, and long enough. Navidrome omits playCount (and "played") for songs
 * that were never played, and sets "starred" only on favorites.
 */
const isCandidate = (s) => s && s.id && !s.playCount && !s.played && !s.starred && (s.duration || 0) > MIN_SECONDS;

function albumGenres(album) {
  const named = asArray(album.genres).map((g) => g && g.name).filter(Boolean);
  return named.length ? named : album.genre ? [album.genre] : [];
}

/**
 * Walks the most played albums and returns { artists: [{id, name}], genres: [name] }
 * for the top TOP_ARTISTS artists. Genres come from the albums seen on the way.
 */
function tasteProfile(username) {
  const artists = new Map();
  const genres = new Set();
  for (let page = 0; page < MAX_ALBUM_PAGES && artists.size < TOP_ARTISTS; page++) {
    const resp = call("getAlbumList2", username, { type: "frequent", size: ALBUM_PAGE, offset: page * ALBUM_PAGE });
    const albums = asArray(resp.albumList2 && resp.albumList2.album);
    for (const a of albums) {
      if (artists.size >= TOP_ARTISTS && !artists.has(a.artistId)) continue;
      if (a.artistId) artists.set(a.artistId, a.artist || "");
      albumGenres(a).forEach((g) => genres.add(g));
    }
    if (albums.length < ALBUM_PAGE) break;
  }
  return { artists: Array.from(artists, ([id, name]) => ({ id, name })), genres: Array.from(genres) };
}

/** Navidrome reports an album's play count as the plays of all its songs, so 0 means none played. */
const isUnplayedAlbum = (a) => !a.playCount && !a.played;

/**
 * IDs of unplayed songs by an artist. Albums the user never played come first, since every song
 * on them qualifies; only one or two albums are opened. Only IDs are kept, to save memory.
 */
function artistCandidates(username, artist, rng) {
  const resp = call("getArtist", username, { id: artist.id });
  const all = asArray(resp.artist && resp.artist.album);
  const unplayed = all.filter(isUnplayedAlbum);
  console.debug("Library Exploration: " + unplayed.length + " of " + all.length + " albums unplayed");
  const albums = shuffle(unplayed, rng).concat(shuffle(all.filter((a) => !isUnplayedAlbum(a)), rng));
  const ids = [];
  for (const album of albums.slice(0, MAX_ALBUMS_PER_ARTIST)) {
    const full = call("getAlbum", username, { id: album.id });
    asArray(full.album && full.album.song).forEach((s) => isCandidate(s) && ids.push(s.id));
    if (ids.length >= ENOUGH_PER_ARTIST) break;
  }
  return shuffle(ids, rng);
}

/** IDs of unplayed songs in a genre. */
function genreCandidates(username, genre, rng) {
  const resp = call("getRandomSongs", username, { genre, size: GENRE_FETCH });
  const ids = asArray(resp.randomSongs && resp.randomSongs.song).filter(isCandidate).map((s) => s.id);
  return shuffle(ids, rng);
}

/**
 * Takes up to n song IDs, one from each list of IDs in turn, so no single artist or genre dominates.
 * `seen` holds IDs already chosen and is updated.
 */
function roundRobin(lists, n, seen) {
  const out = [];
  const queues = lists.map((l) => l.slice());
  while (out.length < n && queues.some((q) => q.length)) {
    for (const q of queues) {
      while (q.length && seen.has(q[0])) q.shift();
      if (q.length && out.length < n) {
        const id = q.shift();
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

/**
 * Returns song IDs for the playlist, or null when the user has no play history to learn from.
 * `rng` is injectable for tests.
 */
function pickSongs(username, rng = Math.random) {
  console.info("Library Exploration: reading top albums for " + username);
  const profile = tasteProfile(username);
  console.info("Library Exploration: " + profile.artists.length + " top artists, " + profile.genres.length + " genres");
  if (!profile.artists.length) return null;

  const artists = sample(profile.artists, PICK_ARTISTS, rng);
  const genres = sample(profile.genres, PICK_GENRES, rng);
  console.info("Library Exploration: looking for unplayed songs by " + artists.length + " artists");
  const artistLists = artists.map((a) => artistCandidates(username, a, rng));
  console.info("Library Exploration: looking for unplayed songs in " + genres.length + " genres");
  const genreLists = genres.map((g) => genreCandidates(username, g, rng));

  const seen = new Set();
  const fromArtists = roundRobin(artistLists, ARTIST_SHARE, seen);
  const fromGenres = roundRobin(genreLists, TARGET - fromArtists.length, seen);
  // If the genres ran short, fill up from the artists.
  const topUp = roundRobin(artistLists, TARGET - fromArtists.length - fromGenres.length, seen);
  return shuffle(fromArtists.concat(fromGenres, topUp), rng);
}

module.exports = { pickSongs, TARGET };
