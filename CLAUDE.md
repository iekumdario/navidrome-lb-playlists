# CLAUDE.md

## Pull requests

- After opening a pull request, always subscribe to its activity (comments, reviews, CI) and watch it until it is merged or closed. Don't ask first.

## Build and test

- `npm test` runs the unit tests; `npm run package` builds `dist/lb-playlists.ndp`.
- Build with extism-js 1.7.0, the version CI pins in `.github/workflows/ci.yml`. Older versions built plugins that crashed with `wasm error: unreachable`.
