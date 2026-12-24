const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { modules, root } = require("./helpers.cjs");

const load = modules();
const { getThumbnailSrc, sameVideoUrl } = load("lib/media-url.ts");
const player = fs.readFileSync(path.join(root, "components/VideoPlayer.tsx"), "utf8");

test("Bilibili 썸네일만 /api/stream을 거치고 다른 외부 썸네일은 그대로 쓴다", () => {
  assert.match(getThumbnailSrc("m1", "https://i0.hdslb.com/bfs/archive/a.jpg"), /^\/api\/stream\?id=m1&type=thumb&v=/);
  assert.equal(getThumbnailSrc("m1", "https://i.ytimg.com/vi/x/hq.jpg"), "https://i.ytimg.com/vi/x/hq.jpg");
});

test("언어 경로가 붙은 채 저장된 Bilibili 주소도 같은 영상으로 본다", async () => {
  const stored = "https://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL/?share_source=copy_web";
  const url = "https://www.bilibili.com/video/BV1isxvzVEmL/?share_source=copy_web";
  const same = sameVideoUrl(url);
  assert.ok(stored.includes(same.where.contains));
  assert.equal(same.matches(stored), true);
  assert.equal(same.matches("https://www.bilibili.com/video/BV1other/?share_source=copy_web"), false);

  const row = { id: "old", title: "예전 영상", sourceUrl: stored, isHidden: false, userId: null };
  const findMany = async ({ where }) => row.sourceUrl.includes(where.sourceUrl.contains) ? [row] : [];
  const { findDuplicateMedia } = modules({ "@/lib/prisma": { prisma: { media: { findMany } } } })("lib/media-db.ts");
  assert.equal((await findDuplicateMedia(url))?.id, "old");
});

test("그 외 사이트는 주소가 같을 때만, YouTube는 영상 ID로 같은 영상을 찾는다", () => {
  assert.equal(sameVideoUrl("https://example.com/v/1").where, "https://example.com/v/1");
  assert.equal(sameVideoUrl("https://example.com/v/1").matches("https://example.com/v/12"), false);
  const youtube = sameVideoUrl("https://youtu.be/dQw4w9WgXcQ?t=3");
  assert.deepEqual(youtube.where, { contains: "dQw4w9WgXcQ" });
  assert.equal(youtube.matches("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), true);
});

test("720p를 만들지 않는 영상은 기다리지 않고 480p 판단으로 넘어간다", () => {
  assert.match(player, /const waitingFor720 = lowTier === null && struggling && effectiveLowStatus === "pending";/);
  assert.match(player, /if \(waitingFor720\) return;/);
});

test("담아 둔 다음 영상은 통신을 기다린 뒤 실제로 옮길 때 목록에서 빠진다", () => {
  assert.match(player, /if \(!await waitUntilOnline\(startTransition\(automatic\)\)\) return;[\s\S]*?onMove\?\.\(\);\s*router\.push\(href\);/);
  const queued = player.slice(player.indexOf("const goQueuedNext"), player.indexOf("const advanceNext"));
  assert.match(queued, /const onMove = \(\) => takeQueuedNext\?\.\(fromId, item\.id\);/);
});
