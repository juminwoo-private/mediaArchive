const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

const alice = { id: "alice", role: "USER" };
let user = alice, db, load, folder;
test.before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-undo-"));
  db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  await db.user.create({ data: { ...alice, username: "a", password: "test" } });
  for (const id of ["a","b","c"]) await db.media.create({ data: { id, userId: "alice", title: id, type: "VIDEO", filePath: id } });
  const prisma = { prisma: db };
  load = modules({ "@/lib/prisma": prisma, "@/lib/api-auth": {
    ...modules({ "@/lib/prisma": prisma, "@/lib/session": {} })("lib/api-auth.ts"), getSessionUser: async () => user,
  } });
});
test.after(async () => { await db.$disconnect(); fs.rmSync(folder, { recursive: true, force: true }); });
const request = body => new Request("http://local/api/undo", { method: "POST", body: JSON.stringify(body) });
const params = { params: Promise.resolve({ mediaId: "a", id: "a" }) };
const restore = undo => load("app/api/undo/route.ts").POST(request({ undo }));

test("시청 상태 취소는 현재 사용자만 한 번, 재생 위치와 기록 시각까지 복원한다", async () => {
  const api = load("app/api/progress/[mediaId]/route.ts");
  const previous = await db.watchProgress.create({ data: { mediaId: "a", userId: "alice", duration: 100, position: 37, updatedAt: new Date(1000000) } });
  const { undo } = await (await api.PUT(null, params)).json();
  user = { id: "bob", role: "ADMIN" };
  assert.equal((await restore(undo)).status, 409);
  user = alice;
  assert.equal((await restore(undo)).status, 200);
  assert.deepEqual(await db.watchProgress.findFirst(), previous);
  assert.equal((await restore(undo)).status, 409);
  const cleared = await (await api.DELETE(null, params)).json();
  assert.equal(await db.watchProgress.count(), 0);
  assert.equal((await restore(cleared.undo)).status, 200);
  assert.deepEqual(await db.watchProgress.findFirst(), previous);
  const changed = await (await api.PUT(null, params)).json();
  await db.watchProgress.updateMany({ data: { position: 72, updatedAt: new Date(2000000) } });
  assert.equal((await restore(changed.undo)).status, 409);
  assert.equal((await db.watchProgress.findFirst()).position, 72);
});

test("숨긴 영상은 방금 발급한 취소 요청으로만 복구한다", async () => {
  const api = load("app/api/media/[id]/visibility/route.ts");
  const { undo } = await (await api.PATCH(request({ isHidden: true }), params)).json();
  assert.equal((await api.PATCH(request({ isHidden: false }), params)).status, 404);
  assert.equal((await restore(undo)).status, 200);
  assert.equal((await db.media.findFirst({ where: { id: "a" } })).isHidden, false);
});

test("재생목록 항목을 원래 순서에 되돌린다", async () => {
  await db.playlist.create({ data: { id:"list", name:"test", userId:"alice", items: { create: ["a","b","c"].map((mediaId,position) => ({ mediaId, position })) } } });
  const api = load("app/api/playlists/[id]/items/route.ts");
  const { undo } = await (await api.DELETE(new Request("http://local/?mediaId=b"), { params: Promise.resolve({ id: "list" }) })).json();
  assert.equal(await db.playlistItem.count(), 2);
  assert.equal((await restore(undo)).status, 200);
  assert.deepEqual((await db.playlistItem.findMany({orderBy:{position:"asc"}})).map(x=>x.mediaId), ["a","b","c"]);
});
