const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");
const seed = require("../lib/music-chart-seed.json");

for (const term of ["week", "month"]) {
  test(`${term} 차트가 미발표·누락 기간을 재시도하고 옛 기록과 새 기록을 함께 보존한다`, async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "music-chart-test-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const stubs = {
      "./runtime-paths": { dataDirectory: () => dir },
      "./music-chart-artwork": { verifiedChartCover: () => null, findCatalogCover: async () => null },
    };
    const { refreshChart } = modules(stubs)("lib/music-charts.ts");
    let now = Date.parse("2027-01-05T12:00:00+09:00");
    t.mock.method(Date, "now", () => now);
    // A long shutdown spans a year boundary and more than one catch-up batch.
    const periods = Array.from({ length: 20 }, (_, i) => {
      const start = term === "week" ? Date.UTC(2027, 0, 3 + i * 7) : Date.UTC(2027, i, 1);
      const iso = timestamp => new Date(timestamp).toISOString().slice(0, 10);
      const key = term === "month" ? iso(start).slice(0, 7).replace("-", "") : "2027" + String(i + 2).padStart(2, "0");
      return { TimeKey: key, strTimes: iso(start) + "~" + iso(start + 6 * 86400_000) };
    });
    const latest = periods.at(-1).TimeKey;
    const unavailable = new Set([periods[0].TimeKey, latest]);
    const fetched = [];
    t.mock.method(global, "fetch", async (url, { body }) => {
      const params = Object.fromEntries(body);
      let list = periods;
      if (!url.endsWith("/datelist")) {
        const key = params.hitYear + params.targetTime;
        fetched.push(key);
        list = unavailable.has(key) ? [] : [{ SERVICE_RANKING: "1", SONG_NAME: "곡 " + key, ARTIST_NAME: "가수" }];
      }
      return Response.json({ ResultStatus: "OK", FormToMap: params, List: list });
    });
    const read = async () => (await modules(stubs)("lib/music-charts.ts").readChartData())[term];

    await assert.rejects(refreshChart(term), AggregateError);
    assert.equal(fetched[0], latest);
    let rows = await read();
    assert.ok(rows.some(row => row.key === periods[1].TimeKey));
    assert.ok(!rows.some(row => row.key === latest));
    unavailable.clear();
    for (let pass = 0; pass < 2; pass++) {
      now += 24 * 3600_000;
      await refreshChart(term);
    }
    rows = await read();
    assert.equal(rows.length, seed[term].length + periods.length);
    assert.equal(rows[0].date, seed[term][0].date);
    assert.equal(rows.at(-1).key, latest);
    assert.equal(new Set(rows.map(row => row.key)).size, rows.length);
    const count = fetched.length;
    now += 24 * 3600_000 - 1;
    await refreshChart(term);
    assert.equal(fetched.length, count);
    now += 1;
    await refreshChart(term);
    assert.equal((await read()).length, rows.length);
    assert.deepEqual(fetched.slice(count), [latest]);
  });
}
