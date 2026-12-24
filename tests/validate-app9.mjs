/* App-level pack checks: tour, today line, featured moment,
 * loading words, battery plan, data sources honesty. */
import assert from "node:assert";
import { TOUR_STEPS, DATA_SOURCES, todayLine, featuredMoment, loadingWords, batteryPlan }
  from "../js/app9.js?v=20261225z";

assert.equal(TOUR_STEPS.length, 3);
assert.ok(TOUR_STEPS.reduce((s, x) => s + x.ms, 0) <= 12000, "tour ~10s");
for (const s of TOUR_STEPS) for (const l of ["zh-HK", "zh-CN", "en"]) assert.ok(s.text[l], `tour ${l}`);
assert.match(TOUR_STEPS[0].text["zh-HK"], /虛構|唔係追蹤/);

const line = todayLine({ commute: 900000, sleep: 3000000 }, "晴 24°C", "zh-HK");
assert.match(line, /模型估計/); assert.match(line, /90萬/); assert.match(line, /晴/);
assert.match(todayLine({ commute: 1, sleep: 2 }, "", "en"), /model estimate/);

const a = featuredMoment(new Date(2026, 11, 24, 9));
const b = featuredMoment(new Date(2026, 11, 24, 22));
assert.equal(a.url, b.url, "featured moment stable within a day");
assert.match(a.url, /seed=\d+&t=.+&lat=.+&lng=.+&z=\d+/);

assert.match(loadingWords(10, { places: 165084 }), /165,084 個地點/);
assert.match(loadingWords(50, {}), /交通路線/);
assert.match(loadingWords(100, {}), /載入完成/);

assert.deepEqual(batteryPlan(true).fpsCap, 20);
assert.equal(batteryPlan(false).fpsCap, 0);

assert.ok(DATA_SOURCES.some((r) => r.kind === "real"));
assert.ok(DATA_SOURCES.some((r) => r.kind === "estimate"));
for (const r of DATA_SOURCES) assert.ok(r.name.en && r.name["zh-HK"]);

console.log("validate-app9 PASS");
