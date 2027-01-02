const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { buildVersion, packagedManifest } = require("../scripts/build-version");

const env = {}; // not process.env: CI sets BUILD_SHA

/** A folder with the two version files, removed afterwards. `git` runs a git command in it. */
function inFolder(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lbp-"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"version":"1.2.3"}');
  fs.writeFileSync(path.join(dir, "manifest.json"), '{"name":"P","version":"1.2.3","permissions":{"http":{}}}');
  const git = (...a) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    fn(dir, git);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a build is named after its commit, and says when there are uncommitted changes", () => {
  inFolder((dir, git) => {
    git("init", "-q");
    assert.strictEqual(buildVersion(dir, env), "1.2.3"); // no commit yet
    git("add", ".");
    git("commit", "-qm", "x");
    const sha = git("rev-parse", "HEAD").slice(0, 7);
    assert.strictEqual(buildVersion(dir, env), "1.2.3+" + sha);
    fs.writeFileSync(path.join(dir, "new.js"), "");
    assert.strictEqual(buildVersion(dir, env), "1.2.3+" + sha + ".dirty");
  });
});

test("without its own repository, a build has the plain version", () => {
  inFolder((dir) => assert.strictEqual(buildVersion(dir, env), "1.2.3"));
  inFolder((dir, git) => {
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "another project");
    const copy = path.join(dir, "copy");
    fs.mkdirSync(copy);
    fs.copyFileSync(path.join(dir, "package.json"), path.join(copy, "package.json"));
    assert.strictEqual(buildVersion(copy, env), "1.2.3");
  });
});

test("the commit named by the workflow wins, and must look like one", () => {
  inFolder((dir) => {
    assert.strictEqual(buildVersion(dir, { BUILD_SHA: "7b9a933e13141ff42c2e1ff8be824023231ddd6d" }), "1.2.3+7b9a933");
    for (const bad of ["master", "7b9a93", "7b9a933; rm"]) assert.throws(() => buildVersion(dir, { BUILD_SHA: bad }), /not a commit/);
  });
});

test("only the packaged manifest gets the commit", () => {
  inFolder((dir) => {
    const before = fs.readFileSync(path.join(dir, "manifest.json"), "utf8");
    const packaged = JSON.parse(packagedManifest(dir, { BUILD_SHA: "7b9a933" }));
    assert.deepStrictEqual(packaged, { name: "P", version: "1.2.3+7b9a933", permissions: { http: {} } });
    assert.strictEqual(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"), before);
  });
});
