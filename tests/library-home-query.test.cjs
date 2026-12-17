const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

function setup(total) {
  const reads = [];
  const load = modules({
    "@/lib/prisma": { prisma: { media: {
      count: async ({ where }) => {
        assert.deepEqual(where, { AND: [{ AND: [{ deletedAt: null }, { isHidden: false }] }] });
        return total;
      },
      findMany: async ({ skip = 0, take, where, orderBy }) => {
        reads.push({ skip, take, where, orderBy });
        return Array.from({ length: Math.min(total - skip, take) }, (_, index) => ({ id: String(skip + index), filePath: "" }));
      },
    } } },
  });
  const { queryLibrary } = load("lib/library-query.ts");
  const { EMPTY_FILTER } = load("lib/media-filter.ts");
  return { reads, query: (page, size, homeSample) => queryLibrary(EMPTY_FILTER, null, page, size, { homeSample }) };
}

test("첫 발견 페이지는 최신 항목을 한 번만 읽고 페이지와 추천에서 공유한다", async () => {
  const { reads, query } = setup(140);
  const result = await query(1, 48, "first-page");
  assert.equal(reads.length, 1);
  assert.equal(reads[0].take, 120);
  assert.deepEqual(reads[0].orderBy.at(-1), { id: "asc" });
  assert.equal(result.total, 140);
  assert.equal(result.items.length, 48);
  assert.equal(result.homeSample.length, 120);
  assert.equal(result.items[0], result.homeSample[0]);
  assert.equal(Object.hasOwn(result.items[0], "filePath"), false);
});

test("다음 페이지에서는 일반 목록만 읽고 유효한 첫 페이지로 보정되면 추천도 불러온다", async () => {
  const later = setup(140);
  const result = await later.query(2, 24, "first-page");
  assert.equal(result.page, 2);
  assert.equal(result.homeSample, undefined);
  assert.deepEqual(later.reads.map(({ skip, take }) => [skip, take]), [[24, 24]]);

  const small = setup(10);
  const clamped = await small.query(5, 24, "first-page");
  assert.equal(clamped.page, 1);
  assert.equal(clamped.homeSample.length, 10);
  assert.equal(small.reads.length, 1);

  const empty = setup(0);
  assert.deepEqual(await empty.query(1, 24, "first-page"), { items: [], total: 0, page: 1, pageSize: 24 });
  assert.equal(empty.reads.length, 0);
});

test("무대 링크는 다음 페이지에서도 비교에 필요한 최신 항목을 읽는다", async () => {
  const { reads, query } = setup(140);
  const result = await query(2, 24, "all-pages");
  assert.equal(result.items[0].id, "24");
  assert.equal(result.homeSample[0].id, "0");
  assert.deepEqual(reads.map(({ skip, take }) => [skip, take]), [[0, 120], [24, 24]]);
});
