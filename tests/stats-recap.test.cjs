const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");
const load = modules();
const { aggregateRecap } = load("lib/stats-recap.ts");
const { safePlaybackReturn } = load("lib/library-navigation.ts");

test("monthly report uses calendar days, excludes future records and retains the 35-day history", () => {
  const rows = [
    new Date(2025, 11, 31, 23), new Date(2026, 0, 1, 0),
    new Date(2026, 0, 1, 5), new Date(2026, 0, 2, 8), new Date(2026, 0, 2, 13),
  ].map(updatedAt => ({ updatedAt, completed: false }));
  const r = aggregateRecap(rows, new Date(2026, 0, 2, 12), 1);
  assert.equal(r.month, "2026-01");
  assert.equal(r.activeDays, 2);
  assert.equal(r.monthlyCount, 3);
  assert.equal(r.peakPeriod, "새벽");
  assert.equal(Object.keys(r.dailyCounts).length, 35);
  assert.equal(r.dailyCounts["2025-12-31"], 1);
  assert.equal(r.dailyCounts["2026-01-02"], 1);
});

test("empty reports have no peak period or active dates", () => {
  const r = aggregateRecap([], new Date(2026, 1, 1), 1);
  assert.equal(r.peakPeriod, null);
  assert.equal(r.activeDays, 0);
  assert.equal(r.monthlyCount, 0);
});

test("shorts week uses seven calendar days and counts a repeated clip once", async () => {
  const visible = { isHidden: false };
  const prisma = { shortsWatch: { async findMany({ where }) {
    assert.deepEqual(where, { userId: "viewer", day: { gte: "2025-12-29", lte: "2026-01-04" }, media: visible });
    return [{ mediaId: "a", day: "2026-01-04", sec: 40 }, { mediaId: "a", day: "2026-01-03", sec: 20 }];
  } } };
  const { getShortsWeek } = modules({ "@/lib/prisma": { prisma } })("lib/user-activity.ts");
  const result = await getShortsWeek("viewer", visible, new Date(2026, 0, 4, 23));
  assert.equal(result.count, 1);
  assert.equal(result.minutes, 1);
  assert.equal(result.rows.length, 2);
});

test("return from player preserves report filters without accepting lookalike URLs", () => {
  const url = "/stats?detail=artist&artist=a&page=3";
  assert.equal(safePlaybackReturn(url), url);
  for (const bad of ["/stats-extra", "/stats/../x", "//stats"]) assert.equal(safePlaybackReturn(bad), undefined);
});

function reportFixture(rows) {
  const prisma = {
    watchProgress: { findMany: async () => rows },
    media: { findMany: async ({ where }) => (where.AND[1].id?.in ?? []).map(id => ({ id, title: "clip " + id })) },
    favorite: { count: async () => 0, findMany: async () => [] },
    playlist: { count: async () => 0 },
  };
  return modules({
    "@/lib/prisma": { prisma },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "me", secretMode: true, role: "ADMIN" }) },
    "@/lib/user-activity": {
      ensureActivitySchema: async () => {},
      getVisitStreak: async () => 1,
      getShortsWeek: async () => ({ count: 0, minutes: 0, rows: [] }),
    },
    ...Object.fromEntries(["StatsRecapExporter", "WatchHeatmap", "FavoriteFourCard", "LoginRequired", "PersonThumbnail", "Icon"]
      .map(name => ["@/components/" + name, name])),
    "next/link": "a",
  })("app/stats/page.tsx").default;
}

function records(count) {
  return Array.from({ length: count }, (_, i) => ({
    updatedAt: new Date(), completed: true, duration: 60, position: 0,
    media: { id: String(i), isHidden: false, thumbnailPath: "cover.jpg", person: { name: "Artist", id: "a" } },
  }));
}

test("even in secret mode monthly poster numbers, ranks and covers exclude hidden records", async () => {
  const rows = records(3);
  for (const row of rows.slice(0, 2)) {
    row.media.isHidden = true;
    row.media.person = { id: "private", name: "Secret", profileImage: "private.jpg" };
  }
  const page = await reportFixture(rows)({ searchParams: Promise.resolve({}) });
  const data = page.props.children.find(node => node?.type === "StatsRecapExporter").props.data;
  assert.equal(data.hiddenExcluded, true);
  assert.equal(data.monthlyMinutes, 1);
  assert.equal(data.monthlyCount, 1);
  assert.deepEqual(data.topPersons, [{ name: "Artist", count: 1 }]);
  assert.equal(data.covers.length, 1);
  assert.match(data.covers[0], /id=2&/);
});

test("last detail page includes only remaining videos and returns to the same page", async () => {
  const page = await reportFixture(records(13))({ searchParams: Promise.resolve({ detail: "month", page: "99" }) });
  const html = require("react-dom/server").renderToStaticMarkup(page);
  assert.equal(html.match(/href="\/play\//g)?.length, 1);
  assert.match(html, /\/play\/12\?return=%2Fstats%3Fdetail%3Dmonth%26page%3D2/);
});

const { coverPlacement } = load("lib/recap-poster.ts");

test("a 1280x720 group shot beats a 200x153 profile without cropping or upscaling", () => {
  for (const style of ["story", "ticket"]) {
    const small = coverPlacement(200, 153, style);
    const wide = coverPlacement(1280, 720, style);
    assert.ok(small.tiny && !small.enough);
    assert.deepEqual([small.w, small.h], [200, 153]);
    assert.ok(wide.enough && wide.score > small.score);
    assert.equal(wide.w, style === "story" ? 1080 : 744);
    assert.ok(Math.abs(wide.h - wide.w * 9 / 16) <= .5);
  }
});

test("portrait, landscape and square covers remain within both the source and the poster", () => {
  for (const style of ["story", "ticket"]) {
    for (const [width, height] of [[480,360],[1080,1920],[4096,4096],[1280,720],[2048,500],[100,125]]) {
      const { w, h, x, y } = coverPlacement(width, height, style);
      assert.ok(w <= width && h <= height);
      assert.ok(x >= 0 && y >= 0);
      assert.ok(x + w <= (style === "story" ? 1080 : 744));
      assert.ok(y + h <= (style === "story" ? 1090 : 588));
    }
  }
});
