const test = require("node:test");
const assert = require("node:assert");
const { withHost, fakeKv } = require("./helpers");

const load = (host) => withHost(host, () => require("../src/schedule"));
const quiet = (fn) => {
  const warn = console.warn;
  const lines = [];
  console.warn = (m) => lines.push(m);
  try {
    return [fn(), lines];
  } finally {
    console.warn = warn;
  }
};

test("picks a random time once and keeps it", () => {
  const kv = fakeKv();
  const s = load(kv);
  const first = s.dailyTime("", () => 0.5);
  assert.deepStrictEqual(first, { hour: 12, minute: 30 });
  assert.deepStrictEqual(s.dailyTime(undefined, () => 0.9), first); // the stored time wins
  assert.strictEqual(s.cronOf(first), "30 12 * * *");
});

test("random times cover the whole day", () => {
  const s = load(fakeKv());
  assert.deepStrictEqual(s.dailyTime("", () => 0), { hour: 0, minute: 0 });
  const s2 = load(fakeKv());
  assert.deepStrictEqual(s2.dailyTime("", () => 0.9999), { hour: 23, minute: 59 });
});

test("a configured time overrides the random one", () => {
  const kv = fakeKv();
  const s = load(kv);
  s.dailyTime("", () => 0.5);
  assert.deepStrictEqual(s.dailyTime(" 6:05 "), { hour: 6, minute: 5 });
  assert.strictEqual(s.fmt({ hour: 6, minute: 5 }), "06:05");
});

test("an invalid configured time falls back to the random one with a warning", () => {
  const s = load(fakeKv());
  for (const bad of ["24:00", "7", "12:60", "noon"]) {
    const [t, warnings] = quiet(() => s.dailyTime(bad, () => 0.25));
    assert.deepStrictEqual(t, { hour: 6, minute: 15 }, bad);
    assert.strictEqual(warnings.length, 1);
  }
});

test("a corrupted stored time is replaced", () => {
  const kv = fakeKv();
  kv.kvSet("schedule:daily", { hour: 99, minute: "x" });
  const s = load(kv);
  assert.deepStrictEqual(s.dailyTime("", () => 0.5), { hour: 12, minute: 30 });
  assert.deepStrictEqual(kv.kvGet("schedule:daily"), { hour: 12, minute: 30 });
});
