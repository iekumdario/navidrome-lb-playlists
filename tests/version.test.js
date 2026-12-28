const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { withHost } = require("./helpers");

const pkg = require("../package.json");
const manifest = require("../manifest.json");

test("package.json and manifest.json have the same, valid version", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  assert.strictEqual(manifest.version, pkg.version, "run `node scripts/sync-version.js` (npm version does it for you)");
});

function userAgent() {
  let seen;
  const host = {
    httpSend({ headers }) {
      seen = headers["User-Agent"];
      return { statusCode: 200, body: "{}" };
    },
  };
  withHost(host, () => require("../src/listenbrainz").userExists("someone"));
  return seen;
}

test("the User-Agent carries the build's version and the repo URL", () => {
  global.__VERSION__ = "9.8.7";
  try {
    assert.strictEqual(userAgent(), "navidrome-lb-playlists/9.8.7 ( https://github.com/iekumdario/navidrome-lb-playlists )");
  } finally {
    delete global.__VERSION__;
  }
  assert.match(userAgent(), /^navidrome-lb-playlists\/dev \(/); // unbundled code, e.g. in tests
});

test("the bundle gets package.json's version", () => {
  execFileSync("node", ["esbuild.js"], { cwd: path.join(__dirname, "..") });
  const bundle = require("node:fs").readFileSync(path.join(__dirname, "..", "dist", "index.js"), "utf8");
  assert.ok(bundle.includes('"' + pkg.version + '"'));
  assert.ok(!bundle.includes("__VERSION__"));
});

test("sync-version.js rewrites only the manifest's version field", () => {
  const fs = require("node:fs");
  const file = path.join(__dirname, "..", "manifest.json");
  const original = fs.readFileSync(file, "utf8");
  try {
    fs.writeFileSync(file, original.replace(/"version": "[^"]*"/, '"version": "0.0.1"'));
    execFileSync("node", ["scripts/sync-version.js"], { cwd: path.join(__dirname, "..") });
    assert.strictEqual(fs.readFileSync(file, "utf8"), original);
  } finally {
    fs.writeFileSync(file, original);
  }
});
