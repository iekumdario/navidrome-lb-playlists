# ListenBrainz Playlists for Navidrome

> **Read this first**
>
> - This plugin was **vibe coded**: written with an AI assistant, and I haven't reviewed every line by hand.
> - It has been tested **only on Navidrome 0.65.0 (b2debbb3)**. Other versions may not work, or may behave differently.
> - **Use it at your own risk.** It creates, renames and overwrites playlists in your Navidrome library, and it sends requests to ListenBrainz if you turn those features on. Back up your data first. There is no warranty (see [LICENSE](LICENSE)).
> - It's shared as-is. Pull requests are welcome, but I'll review and merge them on my own terms (see [CONTRIBUTING.md](CONTRIBUTING.md)). Forks are welcome too.

A Navidrome plugin, written in JavaScript, that creates these playlists for each configured user:

| Playlist | Source | Updated |
|---|---|---|
| Daily Jams, Weekly Jams, Weekly Exploration (off by default) | ListenBrainz | when ListenBrainz publishes a new one |
| Top 100 All Time, On Repeat | Navidrome or ListenBrainz (set per user) | once a month |
| `<year>` Wrapped | Navidrome or ListenBrainz (set per user) | once a year |
| Library Exploration, Forgotten Favorites | Navidrome | once a week |

The plugin runs once a day and only rewrites a playlist when there's something new. The time is random, picked when the plugin is first installed and kept from then on, so installs don't all query ListenBrainz at once. Set **Daily run time** (`HH:MM`, server time) in the plugin settings to choose it yourself; the log shows the time in use when the plugin loads.

ListenBrainz creates Daily Jams in the morning of each user's own timezone (weekly playlists on Monday morning), so a single daily run can be up to a day late. The plugin therefore also checks for new ListenBrainz playlists **12 hours after the daily run**. That second run only does the "Created for you" imports, and does nothing for users who have those playlists turned off.

What each run does:

- **"Created for you" playlists:** imported as soon as ListenBrainz publishes one the plugin hasn't imported yet. A late Weekly Jams is picked up the day it appears.
- **Monthly and yearly playlists:** built once per month or year. With the ListenBrainz source, they're only built once the stats cover the expected period: On Repeat needs last month, Wrapped needs last year, and Top 100 needs stats computed this month. ListenBrainz stats often lag by a couple of weeks. Until they catch up, the plugin logs the period the stats still cover and checks again the next day.

With the defaults, the plugin makes no ListenBrainz requests at all: the ListenBrainz playlists are off and every other playlist uses Navidrome data. A user with any ListenBrainz playlist or source turned on costs 2 ListenBrainz requests per daily run (account check + playlist list), and another 2 for the run 12 hours later if they have Daily Jams, Weekly Jams or Weekly Exploration turned on. Add 1 for each new "created for you" playlist, and 1 for each monthly or yearly playlist that is due and uses the ListenBrainz source. Wrapped from ListenBrainz also takes up to 5 per run until every earlier year has been tried once. With your own stats server, the stats requests and one more user check go there instead. Stats requests ask for twice the playlist size, so songs that aren't in your library don't leave the playlist short.

Wrapped year boundaries are UTC.

Songs from ListenBrainz are mapped to your library with Navidrome's matcher service. It tries the MusicBrainz ID first, then ISRC, then a fuzzy title match. Songs that aren't in your library are skipped.

**Library Exploration** is made from Navidrome data only. It takes the user's 50 most played artists and the genres of their most played albums, samples 10 artists and 10 genres at random, and picks 50 songs the user has never played and hasn't favorited (longer than 60 seconds): about half from the sampled artists and half from the sampled genres. It makes about 25 local Subsonic calls per user per week and no ListenBrainz requests. A user with no play history yet is retried daily. Turn it off per user with the "Library Exploration" override.

**Forgotten Favorites** is made from Navidrome data only: up to 50 random songs the user favorited (starred) but hasn't played in over 90 days, including favorites never played at all. When there aren't 50 of those, the rest is filled with the user's most played songs that also haven't been played in 90 days, from Navidrome's play history. A user with no favorites and no play history gets no playlist (the minimum-songs setting applies). It makes one Subsonic call per user per week (`getStarred2`, which returns all favorites at once), plus a read of the play history when filling up, and no ListenBrainz requests. Turn it off per user with the "Forgotten Favorites" override.

## Tags your library needs

The plugin reads Navidrome's own database, so what it can do depends on how your files are tagged.

| Tag / data | Used by | Notes |
|---|---|---|
| **Genre** | Library Exploration | **Required** for the genre half of the playlist. Genres come from the albums you play most. Without genre tags, only the artist half is built (the playlist may fall short). |
| **Artist** (and **Album artist**) | Library Exploration | Artists are told apart by Navidrome's artist ID, so tag them consistently. |
| **Duration** | Library Exploration | Songs under 60 seconds are skipped. |
| **MusicBrainz recording ID** (and ISRC) | ListenBrainz playlists, and Top 100, On Repeat and Wrapped when the source is ListenBrainz | Songs from ListenBrainz are matched to your library by MusicBrainz ID first, then ISRC, then title, artist and album. Files without MusicBrainz tags can still match on title and artist, less reliably. |
| Play history and favorites | All Navidrome-sourced playlists | Comes from your own listening in Navidrome (plays and stars), not from file tags. |

Genre tags are the main thing to check. [MusicBrainz Picard](https://picard.musicbrainz.org/) can fill in genres (and MusicBrainz IDs) for your files. See its [genre options](https://picard-docs.musicbrainz.org/en/v3.0/config/options_genres.html). Navidrome has to rescan your library after you retag.

## Layout

```
manifest.json        plugin metadata, permissions, config schema (rendered as a form in the UI)
src/index.d.ts       exports + imported Navidrome host functions (needed by extism-js)
src/index.js         nd_on_init / nd_scheduler_callback entry points
src/host.js          JSON wrappers around Navidrome host functions
src/listenbrainz.js  ListenBrainz API client
src/navidrome.js     playlist upsert, matching, play-count aggregation
src/jobs.js          playlist generators and their cron schedules
src/exploration.js   picks songs for Library Exploration
src/favorites.js     picks songs for Forgotten Favorites
src/config.js        reads the per-user settings
src/base64.js        UTF-8/base64 helpers (no Buffer in the WASM runtime)
```

## Prerequisites

1. **Node.js**: used only to bundle the code and run the build scripts.
2. **extism-js 1.7.0**: the compiler that turns the JavaScript bundle into WASM. Releases are at https://github.com/extism/js-pdk/releases.
   Use the same version as CI (pinned, with its SHA-256, in `.github/actions/install-extism-js/action.yml`): older versions, such as 1.2, built plugins that crashed with `wasm error: unreachable`.
   On Windows, install [7-Zip](https://www.7-zip.org/), then download `install-windows.ps1` from the js-pdk repo and run:
   `powershell -executionpolicy bypass -File .\install-windows.ps1`
3. **Binaryen**: `wasm-merge` and `wasm-opt` must be on your `PATH`. Download them from https://github.com/WebAssembly/binaryen/releases.
4. **Navidrome** with plugin support. The `matcher` and `scrobbleRetriever` services are recent additions. The plugin has only been tested on Navidrome 0.65.0 (b2debbb3).

Check the install with `extism-js --version`.

## Build

```sh
npm install
npm run package    # writes dist/plugin.wasm and dist/lb-playlists.ndp
```

The package contains the version and the commit it was built from, such as `1.0.0+7b9a933`. Navidrome shows it on the plugin's page. `.dirty` at the end means there were uncommitted changes.

To try a build that isn't released yet, open its run under [Actions](https://github.com/iekumdario/navidrome-lb-playlists/actions) and download the artifact, for example `lb-playlists-1.0.0-7b9a933.zip`. Unzip it to get `lb-playlists.ndp`.

## Install and configure

1. Turn plugins on in `navidrome.toml`:
   ```toml
   [Plugins]
   Enabled = true
   AutoReload = true    # handy while developing
   LogLevel = "debug"
   ```
   You can use environment variables instead: `ND_PLUGINS_ENABLED=true`, and so on.
2. Download `lb-playlists.ndp` from the [latest release](https://github.com/iekumdario/navidrome-lb-playlists/releases/latest) (or build it, see above) and copy it into `<DataFolder>/plugins/`. Navidrome uses the file name as the plugin ID, so don't rename it. Each release also has an `lb-playlists.ndp.sha256` checksum.
3. In the Navidrome web UI, open the plugin settings. Turn on "Allow all users" or pick specific users, then enable the plugin.

### Update

1. Replace `lb-playlists.ndp` in the `plugins` folder with the new one. Keep the file name: with another name, Navidrome treats it as a new plugin, without your settings, and creates the playlists a second time. Overwrite the old file instead of deleting it first: if Navidrome notices that it's gone, it forgets the settings.
2. In Navidrome's **Plugins** list, press **Rescan**, or restart Navidrome. Until then it keeps using the old version. With `AutoReload = true` this step isn't needed.
3. Enable the plugin again. Navidrome disables a plugin when its file changes, but keeps its settings.

The version on the plugin's page tells you which build is in use.

### Settings

Four plugin-wide settings apply to all users:

- **Playlist name prefix** (default `4U - `) is added to every generated playlist name, so they sort together. Changing it renames each existing playlist the next time it's updated.
- **Minimum songs to update a playlist** (default 10): if fewer songs than this are found in the library, the existing playlist is left unchanged and a warning is logged.
- **Daily run time** (`HH:MM`, server time, default empty): when the daily run happens. Empty means a random time picked on first install and kept. Changes apply when the plugin is reloaded.
- **Stats server address** (default empty): use another server instead of ListenBrainz for listening stats. See [Use your own stats server](#use-your-own-stats-server).

Every user the plugin can access is enrolled automatically. By default every playlist built from Navidrome data is on, the ListenBrainz-only playlists (Daily Jams, Weekly Jams, Weekly Exploration) are off, and Top 100, Wrapped and On Repeat use Navidrome listening data, so no ListenBrainz account is needed. Add a **per-user override** when a user needs something different: ListenBrainz playlists or listening data (their Navidrome username is used as their ListenBrainz username unless you set another), fewer playlists, or no playlists at all ("Generate playlists for this user" off).

The listening data setting is a default for Top 100, Wrapped and On Repeat. Each of the three also has its own "listening data" field in the override. Leave it empty to follow the default, or set it to mix sources (for example, Wrapped from ListenBrainz and On Repeat from Navidrome). Changing a playlist's source rebuilds it on the next run.

> [!WARNING]
> Changing the listening data, or the address of [your own stats server](#use-your-own-stats-server), replaces the songs in the existing Top 100, Wrapped and On Repeat playlists that use it, including Wrapped of earlier years. To keep a playlist as it is, first copy its songs to a new playlist or export it.

For Wrapped of earlier years:

- A year keeps its playlist if the new source has no data for it, or too few songs in your library.
- A playlist you deleted stays deleted.
- ListenBrainz has at most 50 songs for an earlier year, so a playlist made from Navidrome data can become shorter.

If a user's ListenBrainz account doesn't exist, the plugin logs a warning and skips that user's ListenBrainz-based playlists for 7 days. Their Navidrome-based playlists still run. Setting a different ListenBrainz username in an override triggers a new check on the next run. This result is kept in the plugin's KV store because plugins can't write to their own config.

About 30 seconds after the plugin is enabled, it runs every generator once. After that it follows the schedules above.

That first run (and the first run after re-enabling the plugin) also builds a Wrapped playlist for every earlier year the user has plays in, from the year before last back to the year of their first play. Years that already have a playlist are left alone, and years without plays are skipped.

With the ListenBrainz source, earlier years come from ListenBrainz's yearly reports ("Year in Music"), back to 2002:

- **They have at most 50 songs per year,** so these playlists are shorter. [Your own stats server](#use-your-own-stats-server) may offer more.
- **The plugin asks for 5 years per daily run,** so it can take about a week to go through them all. Your own stats server is asked for all years at once.
- **Years without listens** are not asked for again. A year without a report, or with too few songs in your library, is tried again the next month, or when you re-enable the plugin.
- **Years that already have a Wrapped playlist are left alone,** unless you [change the listening data](#settings).

### Use your own stats server

ListenBrainz can take weeks to calculate stats. If a server on your home network offers the same stats in the [ListenBrainz API](https://listenbrainz.readthedocs.io/en/latest/users/api/index.html) format, the plugin can use that one instead:

1. Set **Stats server address** to its **IP address**, for example `http://192.168.1.10:8060`. The `/1` at the end is added if it's missing.
2. In the override of each user who should use it, set the listening data to ListenBrainz. Their ListenBrainz username is also their name on the stats server.
3. If the server asks for a token, add it as that user's **Stats server token**. It is only sent to that server, and the ListenBrainz token only to ListenBrainz.

- **What uses it:** Top 100, Wrapped and On Repeat, for users whose listening data is ListenBrainz. Daily Jams, Weekly Jams and Weekly Exploration still come from ListenBrainz, because only ListenBrainz makes them.
- **Which addresses work:** `10.x.x.x`, `172.16.x.x` to `172.31.x.x`, and `192.168.x.x`. Names such as `localhost`, `server.local` or a Docker container's name don't work, because Navidrome only lets a plugin reach the hosts in its manifest. For another address, change `requiredHosts` in `manifest.json` and build the plugin yourself.
- **On the same machine as Navidrome:** you still need that machine's own network address, such as `192.168.1.10`. `localhost` and `127.0.0.1` are refused, and inside a Docker container they would mean the container itself. On Linux, `hostname -I` lists the machine's addresses; pick the one from your home network. Give the machine a fixed address in your router, so that it doesn't change.
- **If it is down or doesn't know the user,** existing playlists stay as they are and the plugin tries again on the next daily run.
- **Changing the address** rebuilds those playlists on the next run, including Wrapped of earlier years. Copy or export the ones you want to keep first.

The server has to answer `GET /1/user/<name>/listen-count` and `GET /1/stats/user/<name>/recordings?range=<all_time|month|year>&count=<n>`, with periods in UTC. For Wrapped of earlier years it also needs `GET /1/stats/user/<name>/year-in-music/<year>` with `top_recordings`.

## Debugging

- **Logs:** all `console.*` output goes to Navidrome's log, tagged `plugin=lb-playlists`. Filter on that tag.
- **Fast iteration:** with `AutoReload = true`, run `npm run package` and copy the `.ndp` again, then enable the plugin again, as Navidrome disables it when the file changes. That runs `nd_on_init` and triggers the 30-second initial run.
- **Testing logic:** the WASM runtime can't run under Node, but the modules are plain CommonJS. You can unit-test them in Node by stubbing the `Host`, `Memory` and `Config` globals.
- **Runtime limits:** ES2020 only. There's no `setTimeout`, no Node or browser APIs, and HTTP calls are synchronous through Navidrome's `http_send`.

## Known limitations and open questions

- **Smart playlists:** a plugin can't create Navidrome smart playlists, because neither the Subsonic API nor the plugin host services support playlist rules. Instead, the "Navidrome" stats source reads play history through the `scrobbleRetriever` service and rewrites normal playlists on a schedule.
- **ListenBrainz Wrapped:** last year's playlist has up to 100 songs, but earlier years at most 50, because that is all ListenBrainz's yearly reports contain.
- **On Repeat:** with the ListenBrainz source, this uses the previous calendar month. With the Navidrome source, it uses the last 30 days.
- **Configuration access:** only admins can edit plugin settings, so users can't choose their own playlists.
- **Long runs:** a large library or many users could make one scheduler callback slow. If that happens, move the per-user work into the `taskqueue` service.

## License

[MIT](LICENSE). The software comes with no warranty, and you use it at your own risk.
