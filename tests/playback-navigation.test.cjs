const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

function loadQueue() {
  const row = id => ({ id, title: id, filePath: "", sourceUrl: null, thumbnailPath: null });
  const filtered = [row("filtered-first"), row("filtered-next")];
  const all = [...filtered, row("other-stage")];

  return modules({
    "@/lib/prisma": { prisma: { media: { findMany: async ({ where }) => where.filtered ? filtered : all } } },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/library-query": { libraryWhere: filter => ({ filtered: Boolean(filter.q) }), libraryOrderBy: () => [] },
    "@/lib/library-search": { refreshLibrarySearch: async () => {} },
  })("lib/play-queue.ts");
}

test("the playback back link preserves the filtered library page and page size", async () => {
  const { loadPlayQueueWindow } = loadQueue();
  const query = { from: "library", q: "one song", page: "3", size: "48" };
  const loaded = await loadPlayQueueWindow({ currentId: "filtered-first", query, user: null });

  assert.equal(loaded.back.href, "/library?q=one+song&page=3&size=48");
  assert.equal(loaded.listQuery, "?q=one+song&from=library&page=3&size=48");
  assert.equal(loaded.nextMedia.id, "filtered-next");
  assert.equal(loaded.firstMedia, null);

  // 마지막 영상에서는 nextMedia=null 계약을 유지하면서 1번째 순환 대상(firstMedia)을 돌려준다
  const atEnd = await loadPlayQueueWindow({ currentId: "filtered-next", query, user: null });
  assert.equal(atEnd.nextMedia, null);
  assert.equal(atEnd.firstMedia?.id, "filtered-first");
});

test("a related stage outside the filtered results keeps the back link and uses the full queue", async () => {
  const { loadPlayQueueWindow, searchParamsFromQueryString } = loadQueue();
  const query = { from: "library", q: "one song", page: "3", size: "9" };
  const opened = await loadPlayQueueWindow({ currentId: "other-stage", query, user: null });
  const nextQuery = searchParamsFromQueryString(opened.listQuery);
  const subsequent = await loadPlayQueueWindow({ currentId: "filtered-next", query: nextQuery, user: null });
  const start = await loadPlayQueueWindow({ edge: "start", query: nextQuery, user: null });

  assert.equal(opened.back.href, "/library?q=one+song&page=3&size=9");
  assert.equal(subsequent.back.href, opened.back.href);
  assert.equal(subsequent.nextMedia.id, "other-stage");
  assert.equal(start.queue.total, 3);
});

test("history preserves selected date, tab and page when returning from playback", async () => {
  const { loadPlayQueueWindow, searchParamsFromQueryString } = loadQueue();
  for (const [href, label] of [["/history?page=2&date=2026-12-15", "시청 기록"], ["/history?page=1&tab=later", "나중에 볼"]]) {
    const first = await loadPlayQueueWindow({ currentId: "filtered-first", query: { return: href }, user: null });
    const next = await loadPlayQueueWindow({ currentId: "filtered-next", query: searchParamsFromQueryString(first.listQuery), user: null });
    assert.deepEqual(next.back, { href, label });
  }
});

test("scene and stage links preserve the artist and song after playing the next video", async () => {
  const { loadPlayQueueWindow, searchParamsFromQueryString } = loadQueue();
  for (const [href, label] of [["/history?tab=scenes&person=artist", "명장면"],
    ["/discover/stages?" + new URLSearchParams({ person: "artist", song: "A & B" }), "무대 도감"]]) {
    const first = await loadPlayQueueWindow({ currentId: "filtered-first", query: { return: href, t: "15" }, user: null });
    const next = await loadPlayQueueWindow({ currentId: "filtered-next", query: searchParamsFromQueryString(first.listQuery), user: null });
    assert.deepEqual(next.back, { href, label });
    assert.equal(searchParamsFromQueryString(first.listQuery).t, undefined);
  }
});

test("playback rejects return URLs outside the archive", async () => {
  const { loadPlayQueueWindow } = loadQueue();
  const loaded = await loadPlayQueueWindow({
    currentId: "filtered-first",
    query: { from: "library", return: "//example.com", page: "-3", size: "20" },
    user: null,
  });

  assert.equal(loaded.back.href, "/library");
  assert.equal(loaded.listQuery, "?from=library");
});
