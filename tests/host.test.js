const test = require("node:test");
const assert = require("node:assert");
const path = require("path");

// host.js needs the WASM runtime's globals (Host, Memory). Fake them to check that every host call
// frees the request block and the response block it reads, so memory doesn't pile up within a run.
function loadHost(responseJson) {
  const freed = [];
  let next = 100;
  const blocks = new Map();
  global.Memory = {
    fromString(s) {
      const offset = next++;
      blocks.set(offset, s);
      return { offset, free: () => freed.push(offset) };
    },
    find(offset) {
      return blocks.has(offset) ? { readString: () => blocks.get(offset), free: () => freed.push(offset) } : undefined;
    },
  };
  global.Host = {
    getFunctions: () => ({
      kvstore_get: () => {
        const out = next++;
        blocks.set(out, responseJson);
        return out;
      },
    }),
  };
  const file = path.join(__dirname, "..", "src", "host.js");
  delete require.cache[file];
  return { host: require(file), freed };
}

test("host calls free their request and response blocks", () => {
  const { host, freed } = loadHost(JSON.stringify({ exists: true, value: "e30=" }));
  try {
    assert.deepStrictEqual(host.kvGet("k"), {});
    assert.deepStrictEqual(freed, [100, 101]);
  } finally {
    delete global.Memory;
    delete global.Host;
  }
});
