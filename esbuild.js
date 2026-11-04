// Bundles src/ into a single CommonJS file that extism-js compiles to WASM.
// extism-js requires CJS output and supports at most ES2020.
require("esbuild")
  .build({
    entryPoints: ["src/index.js"],
    outdir: "dist",
    bundle: true,
    sourcemap: true,
    minify: false,
    format: "cjs",
    target: ["es2020"],
  })
  .catch(() => process.exit(1));
