// Copies the version from package.json into manifest.json, so there is one place to set it.
// `npm version <x.y.z>` runs this automatically (see the "version" script in package.json).
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const manifestPath = path.join(root, "manifest.json");
const text = fs.readFileSync(manifestPath, "utf8");
const next = text.replace(/("version"\s*:\s*)"[^"]*"/, '$1"' + version + '"');
if (next === text && !text.includes('"version": "' + version + '"')) {
  throw new Error("could not find a version field in manifest.json");
}
fs.writeFileSync(manifestPath, next);
console.log("manifest.json version is " + version);
