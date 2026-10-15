const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");
let folder, db, user, load;
const saved = { ...process.env };
test.before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-recovery-"));
  process.env.MEDIA_ARCHIVE_DATA_DIR = folder; process.env.MEDIA_ARCHIVE_MEDIA_DIR = path.join(folder, "media"); process.env.DATABASE_URL = "file:" + path.join(folder, "live.db").replaceAll("\\", "/");
  fs.mkdirSync(process.env.MEDIA_ARCHIVE_MEDIA_DIR);
  db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  await db.user.create({ data: { id: "owner", username: "owner", password: "test", role: "ADMIN" } });
  user = { id: "owner", username: "owner", role: "ADMIN" };
  load = modules({ "@/lib/prisma": { prisma: db }, "@/lib/api-auth": { getSessionUser: async () => user, unauthorized: () => Response.json({}, { status: 401 }), forbidden: () => Response.json({}, { status: 403 }), notFound: () => Response.json({}, { status: 404 }), canEditMedia: (u, m) => u?.role === "ADMIN" || u?.id === m.userId } });
});
test.after(async () => {
  await db?.$disconnect();
  for (const key of ["MEDIA_ARCHIVE_DATA_DIR", "MEDIA_ARCHIVE_MEDIA_DIR", "DATABASE_URL"]) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  fs.rmSync(folder, { recursive: true, force: true });
});
const req = (body, method = "POST") => new Request("http://local/api", { method, body: JSON.stringify(body) });

test("휴지통은 파일·즐겨찾기·이어보기를 보존하며 복원하고, 영구 삭제는 별도 확인한다", async () => {
  const file = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "test.mp4"); fs.writeFileSync(file, "test-video");
  await db.media.create({ data: { id: "video", userId: user.id, title: "video", filePath: file, type: "VIDEO", favorites: { create: { userId: user.id } }, watchProgress: { create: { userId: user.id, position: 30, duration: 60, completed: false } } } });
  const api = load("app/api/media/[id]/route.ts");
  assert.equal((await api.DELETE(req({}, "DELETE"), { params: Promise.resolve({ id: "video" }) })).status, 200);
  assert.ok((await db.media.findUnique({ where: { id: "video" } })).deletedAt);
  assert.equal(fs.readFileSync(file, "utf8"), "test-video"); assert.equal(await db.favorite.count(), 1); assert.equal(await db.watchProgress.count(), 1);
  const visibility = load("lib/media-visibility.ts"); assert.equal(await db.media.count({ where: visibility.visibleMediaWhere(user) }), 0);
  const trash = load("app/api/library/trash/route.ts");
  assert.equal((await (await trash.GET()).json()).items.length, 1);
  assert.equal((await trash.POST(req({ id: "video" }))).status, 200);
  assert.equal(await db.media.count({ where: visibility.visibleMediaWhere(user) }), 1);
  await api.DELETE(req({}, "DELETE"), { params: Promise.resolve({ id: "video" }) });
  assert.equal((await trash.DELETE(req({ id: "video" }, "DELETE"))).status, 400);
  assert.equal((await trash.DELETE(req({ id: "video", confirm: "PERMANENT_DELETE" }, "DELETE"))).status, 200);
  assert.equal(fs.existsSync(file), false); assert.equal(await db.favorite.count(), 0);
});

test("WAL 쓰기 중 스냅샷이 최신 데이터를 포함하고 검증·재시작 복원 전 백업을 보존한다", async () => {
  await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  await db.settings.upsert({ where: { key: "test" }, create: { key: "test", value: "snapshot-value" }, update: { value: "snapshot-value" } });
  const backups = load("lib/library-backups.ts"); const backup = await backups.createLibraryBackup();
  const snapshot = new PrismaClient({ datasources: { db: { url: "file:" + backup.file.replaceAll("\\", "/") } } });
  assert.equal((await snapshot.settings.findUnique({ where: { key: "test" } })).value, "snapshot-value"); await snapshot.$disconnect();
  const restore = require("../scripts/restore-library.cjs");
  await assert.rejects(restore.stageRestore(Buffer.from("not a sqlite database")), /SQLite/);
  const staged = await restore.stageRestore(fs.readFileSync(backup.file)); assert.equal(staged.counts.User, 1);
  await db.settings.update({ where: { key: "test" }, data: { value: "later-value" } });
  await restore.queueRestore(staged.id); await db.$disconnect();
  assert.equal(await restore.applyPendingRestore(), true);
  assert.equal((await db.settings.findUnique({ where: { key: "test" } })).value, "snapshot-value");
  assert.ok(fs.readdirSync(path.join(folder, "backups")).some(n => n.startsWith("library-before-restore-")));
});

test("영구 삭제는 같은 파일의 상대 경로 별칭을 보호하고 사라진 원본도 정리할 수 있다", async () => {
  const file = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "shared.mp4"); fs.writeFileSync(file, "shared");
  await db.media.createMany({ data: [{ id: "shared-trash", userId: user.id, title: "trash", type: "VIDEO", filePath: file, deletedAt: new Date() }, { id: "shared-live", userId: user.id, title: "live", type: "VIDEO", filePath: "/media/shared.mp4" }] });
  const trash = load("app/api/library/trash/route.ts");
  assert.equal((await trash.DELETE(req({ id: "shared-trash", confirm: "PERMANENT_DELETE" }, "DELETE"))).status, 409);
  assert.equal(fs.existsSync(file), true);
  await db.media.delete({ where: { id: "shared-live" } }); fs.unlinkSync(file);
  assert.equal((await trash.DELETE(req({ id: "shared-trash", confirm: "PERMANENT_DELETE" }, "DELETE"))).status, 200);
  const family = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "family");
  fs.writeFileSync(family + ".mp4", "one"); fs.writeFileSync(family + ".mkv", "two"); fs.writeFileSync(family + ".en.vtt", "WEBVTT");
  await db.media.createMany({ data: [{ id: "family-trash", userId: user.id, title: "trash", type: "VIDEO", filePath: family + ".mp4", deletedAt: new Date() }, { id: "family-live", userId: user.id, title: "live", type: "VIDEO", filePath: family + ".mkv" }] });
  assert.equal((await trash.DELETE(req({ id: "family-trash", confirm: "PERMANENT_DELETE" }, "DELETE"))).status, 409);
  assert.equal(fs.existsSync(family + ".en.vtt"), true);
});
