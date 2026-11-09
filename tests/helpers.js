// Test helpers: load plugin modules with a fake "./host" module, since the real one needs
// Navidrome's WASM runtime.
const Module = require("module");
const path = require("path");

/** Runs `fn` while any require("./host") from src/ resolves to `fakeHost`, with fresh module instances. */
function withHost(fakeHost, fn) {
  const srcDir = path.join(__dirname, "..", "src") + path.sep;
  const originalLoad = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (request === "./host" && parent && parent.filename && parent.filename.startsWith(srcDir)) return fakeHost;
    return originalLoad.call(this, request, parent, ...rest);
  };
  for (const key of Object.keys(require.cache)) if (key.startsWith(srcDir)) delete require.cache[key];
  try {
    return fn();
  } finally {
    Module._load = originalLoad;
    for (const key of Object.keys(require.cache)) if (key.startsWith(srcDir)) delete require.cache[key];
  }
}

/** In-memory KV store with the same shape as host.kv*. */
function fakeKv() {
  const store = new Map();
  return {
    kvGet: (k) => (store.has(k) ? store.get(k) : null),
    kvSet: (k, v) => void store.set(k, v),
    kvDelete: (k) => void store.delete(k),
    kvSetWithTtl: (k, v) => void store.set(k, v),
    store,
  };
}

module.exports = { withHost, fakeKv };
