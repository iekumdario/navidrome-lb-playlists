// Creates dist/lb-playlists.ndp (a zip with manifest.json and plugin.wasm at the root).
// The file name (without .ndp) becomes the plugin ID in Navidrome.
const path = require("path");
const AdmZip = require("adm-zip");

const root = path.join(__dirname, "..");
const zip = new AdmZip();
zip.addLocalFile(path.join(root, "manifest.json"));
zip.addLocalFile(path.join(root, "dist", "plugin.wasm"));
const out = path.join(root, "dist", "lb-playlists.ndp");
zip.writeZip(out);
console.log("Wrote " + out);
