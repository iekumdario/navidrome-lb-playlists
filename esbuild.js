// Bundles src/ into a single CommonJS file that extism-js compiles to WASM.
// extism-js requires CJS output and supports at most ES2020.
const { version } = require("./package.json");

require("esbuild")
  .build({
    entryPoints: ["src/index.js"],
    outdir: "dist",
    bundle: true,
    sourcemap: true,
    minify: false,
    format: "cjs",
    target: ["es2020"],
    define: { __VERSION__: JSON.stringify(version) }, // used in the ListenBrainz User-Agent
  })
  .catch(() => process.exit(1));
