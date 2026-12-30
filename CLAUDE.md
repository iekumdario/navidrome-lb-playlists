# CLAUDE.md

## Pull requests

- After opening a pull request, always subscribe to its activity (comments, reviews, CI) and watch it until it is merged or closed. Don't ask first.

## Build and test

- `npm test` runs the unit tests; `npm run package` builds `dist/lb-playlists.ndp`.
- Build with extism-js 1.7.0, the version CI pins in `.github/actions/install-extism-js/action.yml` (with SHA-256 hashes: update them together). Older versions built plugins that crashed with `wasm error: unreachable`.
- Releases: the version is set only in `package.json` (`npm version X.Y.Z --no-git-tag-version`, then commit and merge). Pushing a `vX.Y.Z` tag publishes the GitHub release, so never push a tag without the user asking.
