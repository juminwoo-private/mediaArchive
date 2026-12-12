const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("대기열은 중복 없이 다음 위치와 끝 위치를 적용하고 잘못된 ID를 제외한다", () => {
  const { addInstantQueueItem, sanitizeQueueIds, INSTANT_QUEUE_LIMIT } = modules()("lib/instant-queue.ts");
  assert.deepEqual(sanitizeQueueIds(["a", null, "", "b", "a", 1]), ["a", "b"]);
  assert.deepEqual(addInstantQueueItem(["a", "b", "c"], "c", "next"), ["c", "a", "b"]);
  assert.deepEqual(addInstantQueueItem(["a", "b"], "a", "end"), ["a", "b"]);
  const full = Array.from({ length: INSTANT_QUEUE_LIMIT }, (_, index) => String(index));
  assert.equal(addInstantQueueItem(full, "new", "next").length, INSTANT_QUEUE_LIMIT);
});

test("대기열 조회와 플레이리스트 저장은 현재 계정에서 보이는 영상만 요청 순서대로 처리한다", async () => {
  let query, written;
  const rows = [{ id: "local", title: "Local" }, { id: "youtube", title: "YouTube" }];
  const json = (data, init = {}) => new Response(JSON.stringify(data), init);
  const { POST } = modules({
    "next/server": { NextResponse: { json } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "viewer" }), unauthorized: () => json({}, { status: 401 }) },
    "@/lib/prisma": { prisma: {
      media: { findMany: async input => { query = input; return rows; } },
      playlist: { create: async input => { written = input; return { id: "saved", name: "My queue" }; } },
    } },
    "@/lib/media-visibility": { visibleMediaWhere: user => ({ visibleTo: user.id }) },
    "@/lib/play-queue": { toQueueWindowItem: row => row },
    "@/lib/playlists": { normalizePlaylistName: name => typeof name === "string" ? name.trim() : null },
  })("app/api/instant-queue/route.ts");
  const request = (body) => new Request("http://localhost/api/instant-queue", { method: "POST", body: JSON.stringify(body) });
  const ids = ["youtube", "hidden", "local", "youtube"];
  const result = await POST(request({ ids }));
  assert.deepEqual((await result.json()).items.map(item => item.id), ["youtube", "local"]);
  assert.deepEqual(query.where.AND, [{ visibleTo: "viewer" }, { id: { in: ["youtube", "hidden", "local"] }, type: "VIDEO" }]);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  const saved = await POST(request({ ids, name: "My queue" }));
  assert.equal(saved.status, 201);
  assert.equal(written.data.userId, "viewer");
  assert.deepEqual(written.data.items.create, [{ mediaId: "youtube", position: 0 }, { mediaId: "local", position: 1 }]);
});
