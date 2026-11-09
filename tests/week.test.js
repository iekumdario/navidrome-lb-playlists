const test = require("node:test");
const assert = require("node:assert");
const { withHost } = require("./helpers");

const weekKey = (iso) => withHost({}, () => require("../src/jobs").calendar(Date.parse(iso)).weekKey);

test("ISO week keys, including year boundaries", () => {
  assert.strictEqual(weekKey("2026-11-05T00:00:00Z"), "2026-W45");
  assert.strictEqual(weekKey("2026-01-01T00:00:00Z"), "2026-W01");
  assert.strictEqual(weekKey("2027-01-01T00:00:00Z"), "2026-W53");
  assert.strictEqual(weekKey("2024-12-30T00:00:00Z"), "2025-W01");
});
