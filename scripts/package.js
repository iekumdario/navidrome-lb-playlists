// Creates dist/lb-playlists.ndp (a zip with manifest.json and plugin.wasm at the root).
// The file name (without .ndp) becomes the plugin ID in Navidrome, so it must stay the same: the version and
// commit go in the packaged manifest instead.
const path = require("path");
const AdmZip = require("adm-zip");
const { packagedManifest } = require("./build-version");

const root = path.join(__dirname, "..");
const zip = new AdmZip();
const manifest = packagedManifest();
zip.addFile("manifest.json", Buffer.from(manifest));
zip.addLocalFile(path.join(root, "dist", "plugin.wasm"));
const out = path.join(root, "dist", "lb-playlists.ndp");
zip.writeZip(out);
console.log("Wrote " + out + " (version " + JSON.parse(manifest).version + ")");
