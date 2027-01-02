// The version a build shows in Navidrome: package.json's version plus the commit it was built from,
// such as 1.0.0+7b9a933, or 1.0.0+7b9a933.dirty with uncommitted changes. Without git it is just 1.0.0.
// Run directly, it prints that version, or with --file a form for file names: 1.0.0-7b9a933.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

function commit(root, env) {
  // GitHub builds pull requests from a temporary merge commit, so the workflow names the real one.
  if (env.BUILD_SHA) {
    if (!/^[0-9a-f]{7,64}$/.test(env.BUILD_SHA)) throw new Error("BUILD_SHA is not a commit: " + env.BUILD_SHA);
    return env.BUILD_SHA.slice(0, 7);
  }
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    // A copy without its own .git, inside some other repository, must not take that one's commit.
    if (fs.realpathSync(git("rev-parse", "--show-toplevel")) !== fs.realpathSync(root)) return "";
    return git("rev-parse", "HEAD").slice(0, 7) + (git("status", "--porcelain") ? ".dirty" : "");
  } catch (e) {
    return ""; // no git, or no commit yet
  }
}

function buildVersion(root = ROOT, env = process.env) {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const sha = commit(root, env);
  return sha ? version + "+" + sha : version;
}

/** The manifest for the package. The committed manifest.json keeps the plain version. */
function packagedManifest(root = ROOT, env = process.env) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  return JSON.stringify({ ...manifest, version: buildVersion(root, env) }, null, 2) + "\n";
}

module.exports = { buildVersion, packagedManifest };

if (require.main === module) console.log(process.argv.includes("--file") ? buildVersion().replace("+", "-") : buildVersion());
