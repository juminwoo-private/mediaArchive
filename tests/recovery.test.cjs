const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { Readable } = require("node:stream");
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
  const upload = load("app/api/library/restore/route.ts");
  const response = await upload.POST(new Request("http://local/api", { method: "POST", headers: { "Content-Type": "application/octet-stream" },
    duplex: "half", body: Readable.toWeb(fs.createReadStream(backup.file, { highWaterMark: 512 })) }));
  assert.equal(response.status, 200);
  const staged = await response.json();
  assert.equal(staged.counts.User, 1);
  assert.equal(staged.bytes, backup.bytes);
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
  assert.equal((await purge("shared-trash", (await (await trash.GET(new Request("http://local/api?preview=shared-trash"))).json()).token)).status, 409);
  assert.equal(fs.existsSync(file), true);
  await db.media.delete({ where: { id: "shared-live" } }); fs.unlinkSync(file);
  assert.equal((await trash.DELETE(req({ id: "shared-trash", confirm: "PERMANENT_DELETE" }, "DELETE"))).status, 200);
  const family = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "family");
  fs.writeFileSync(family + ".mp4", "one"); fs.writeFileSync(family + ".mkv", "two"); fs.writeFileSync(family + ".en.vtt", "WEBVTT");
  await db.media.createMany({ data: [{ id: "family-trash", userId: user.id, title: "trash", type: "VIDEO", filePath: family + ".mp4", deletedAt: new Date() }, { id: "family-live", userId: user.id, title: "live", type: "VIDEO", filePath: family + ".mkv" }] });
  assert.equal((await purge("family-trash", (await (await trash.GET(new Request("http://local/api?preview=family-trash"))).json()).token)).status, 409);
  assert.equal(fs.existsSync(family + ".en.vtt"), true);
});

async function trashFixture(id, preview = false) {
  const file = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, id + ".mp4");
  fs.writeFileSync(file, "original");
  if (preview) fs.writeFileSync(file.slice(0, -4) + ".preview.jpg", "preview");
  const row = await db.media.create({ data: { id, userId: user.id, title: id, type: "VIDEO", filePath: file } });
  await load("lib/trash-files.ts").moveToTrash([row]);
  return file;
}
const trashApi = () => load("app/api/library/trash/route.ts");
const purge = (id, token) => trashApi().DELETE(req({ id, token, confirm: "PERMANENT_DELETE" }, "DELETE"));
const denied = () => Object.assign(new Error("denied"), { code: "EACCES" });
const io = require("node:fs/promises");

test("같은 크기로 교체된 파일과 접근 거부된 원본을 삭제하지 않는다", async t => {
  const file = await trashFixture("changed");
  const stat = io.lstat;
  t.mock.method(io, "lstat", async (name, opts) => {
    if (name === file) throw denied();
    return stat(name, opts);
  });
  assert.equal((await purge("changed")).status, 503);
  t.mock.restoreAll();
  fs.writeFileSync(file, "replaced");
  fs.utimesSync(file, 1000, 1000);
  assert.equal((await purge("changed")).status, 409);
  assert.equal(fs.readFileSync(file, "utf8"), "replaced");
  assert.ok((await db.media.findUnique({ where: { id: "changed" } })).deletedAt);
});

test("두 번째 이동에 실패하면 원본 및 DB를 복구한다", async t => {
  const file = await trashFixture("rollback", true);
  const rename = io.rename;
  let count = 0;
  t.mock.method(io, "rename", async (from, to) => {
    if (++count === 2) throw denied();
    return rename(from, to);
  });
  assert.equal((await purge("rollback")).status, 503);
  assert.equal(count, 2);
  assert.equal(fs.readFileSync(file, "utf8"), "original");
  assert.equal(fs.readFileSync(file.slice(0, -4) + ".preview.jpg", "utf8"), "preview");
  assert.ok((await db.media.findUnique({ where: { id: "rollback" } })).deletedAt);
  assert.equal(await db.settings.count({ where: { key: "TRASH_PENDING:rollback" } }), 0);
});

test("최종 정리 실패 후 재시도해도 새 원본은 건드리지 않는다", async t => {
  const file = await trashFixture("retry");
  t.mock.method(io, "unlink", async () => { throw denied(); });
  assert.equal((await (await purge("retry")).json()).pending, true);
  t.mock.restoreAll();
  fs.writeFileSync(file, "new");
  assert.equal((await trashApi().POST(req({ id: "retry", retry: true }))).status, 200);
  assert.equal(fs.readFileSync(file, "utf8"), "new");
  assert.equal(fs.readdirSync(path.dirname(file)).some(name => name.endsWith(".pending")), false);
});

test("복원 후 이전 삭제 요청을 거부하며 공용 자막이 없는 동명 파일은 허용한다", async () => {
  const file = await trashFixture("distinct");
  const where = { id: "distinct" };
  const stale = await db.media.findUnique({ where });
  assert.equal((await trashApi().POST(req(where))).status, 200);
  await assert.rejects(load("lib/trash-files.ts").purgeTrash(stale));
  assert.ok(fs.existsSync(file));
  const other = file.slice(0, -4) + ".mkv";
  fs.writeFileSync(other, "other");
  await db.media.create({ data: { id: "other", userId: user.id, title: "other", type: "VIDEO", filePath: other } });
  await load("lib/trash-files.ts").moveToTrash([await db.media.findUnique({ where })]);
  assert.equal((await purge("distinct")).status, 200);
  assert.ok(fs.existsSync(other));
});

test("시크릿 링크 삭제 시 다른 폴더를 읽지 않고 다운로드 기록과 자막 색인을 정리한다", async t => {
  const mediaId = "hidden-link";
  const url = "https://example.invalid/hidden";
  await db.media.create({ data: { id: mediaId, userId: user.id, title: mediaId, type: "VIDEO", filePath: "", sourceUrl: url, isHidden: true, deletedAt: new Date() } });
  await db.downloadJob.create({ data: { mediaId, url, quality: "best", options: "{}", status: "DONE" } });
  await db.subtitleIndexMeta.create({ data: { mediaId, fingerprint: "test" } });
  await db.subtitleCueIndex.create({ data: { mediaId, cueId: "1", startSec: 0, original: "", translation: "", searchText: "test" } });
  t.mock.method(io, "readdir", async () => { throw denied(); });
  assert.equal((await purge(mediaId)).status, 404);
  user.secretMode = true;
  try { assert.equal((await purge(mediaId)).status, 200); } finally { user.secretMode = false; }
  for (const table of [db.downloadJob, db.subtitleIndexMeta, db.subtitleCueIndex]) assert.equal(await table.count({ where: { mediaId } }), 0);
});

test("휴지통은 200건을 넘겨서도 누락 없이 탐색할 수 있다", async () => {
  const deletedAt = new Date(Date.now() + 10000);
  await db.media.createMany({ data: Array.from({length: 205}, (_, i) => ({id: "page-" + i, userId: user.id, type: "VIDEO", title: "page", filePath: "", deletedAt })) });
  const ids = new Set();
  for (let offset = 0; offset <= 200; offset += 50) {
    const page = await (await trashApi().GET(new Request("http://local/api?offset=" + offset))).json();
    if (offset < 200) assert.equal(page.more, true);
    for (const item of page.items) if (item.id.startsWith("page-")) ids.add(item.id);
  }
  assert.equal(ids.size, 205);
});

test("시작 시 중단된 삭제를 복구하고 경로가 충돌하면 재시도 기록을 보존한다", async () => {
  const { randomUUID } = require("node:crypto");
  for (const [id, conflict] of [["startup-restore", false], ["startup-conflict", true]]) {
    const file = fs.realpathSync(await trashFixture(id));
    const staged = path.join(path.dirname(file), `.archive-trash-${randomUUID()}.pending`);
    const [{ signature, bytes }] = (await load("lib/trash-files.ts").inspectTrash(await db.media.findUnique({ where: { id } }))).files;
    fs.renameSync(file, staged);
    if (conflict) fs.writeFileSync(file, "new file");
    await db.settings.create({ data: { key: "TRASH_PENDING:" + id, value: JSON.stringify({
      owner: user.id, hidden: false, committed: false, moves: [{ file, staged, signature, bytes }],
    }) } });
  }
  await load("lib/trash-files.ts").recoverPendingTrash();
  const media = process.env.MEDIA_ARCHIVE_MEDIA_DIR;
  assert.equal(fs.readFileSync(path.join(media, "startup-restore.mp4"), "utf8"), "original");
  assert.equal(fs.readFileSync(path.join(media, "startup-conflict.mp4"), "utf8"), "new file");
  assert.equal(await db.settings.count({ where: { key: "TRASH_PENDING:startup-restore" } }), 0);
  assert.equal(await db.settings.count({ where: { key: "TRASH_PENDING:startup-conflict" } }), 1);
});

test("휴지통 검색과 크기 정렬은 선택 복원에 필요한 삭제 시각을 유지한다", async () => {
  const deletedAt = new Date();
  await db.media.createMany({ data: [
    { id: "batch-a", title: "batch recovery", fileSize: 10, thumbnailPath: "/media/a.jpg" },
    { id: "batch-b", title: "batch recovery", fileSize: 99 },
    { id: "batch-private", title: "batch recovery", fileSize: 100, isHidden: true },
  ].map(row => ({ ...row, userId: user.id, type: "VIDEO", filePath: "", deletedAt })) });
  const response = await trashApi().GET(new Request("http://local/api?q=batch+recovery&sort=size"));
  const { items } = await response.json();
  assert.deepEqual(items.map(row => row.id), ["batch-b", "batch-a"]);
  assert.match(items[1].thumbnail, /type=trash-thumb/);
  const batch = items.map(({ id, deletedAt }) => ({ id, deletedAt }));
  assert.equal((await trashApi().POST(req({ items: [batch[0], { ...batch[1], deletedAt: "stale" }] }))).status, 409);
  assert.equal(await db.media.count({ where: { id: { in: ["batch-a", "batch-b"] }, deletedAt: { not: null } } }), 2);
  assert.deepEqual(await (await trashApi().POST(req({ items: batch }))).json(), { success: true, restored: 2 });
});

test("영구 삭제 미리보기에 대상 경로와 실제로 확보할 수 있는 예상 용량을 표시한다", async () => {
  const file = fs.realpathSync(await trashFixture("preview-paths", true));
  const otherLink = path.join(path.dirname(file), "retained-hardlink.mp4");
  fs.linkSync(file, otherLink);
  const response = await trashApi().GET(new Request("http://local/api?preview=preview-paths"));
  assert.equal(response.status, 200);
  const summary = await response.json();
  assert.equal(summary.count, 2);
  assert.equal(summary.bytes, 15);
  assert.equal(summary.reclaimableBytes, 7);
  assert.ok(summary.paths.some(entry => entry.path === file && !entry.backedUp));
  assert.equal(fs.readFileSync(file, "utf8"), "original");
});

test("영구 삭제는 폴더 단위로 공유 경로를 검사하고 이름이 다른 링크를 보호한다", async t => {
  const target = await trashFixture("shared-target");
  const directory = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "many-references");
  fs.mkdirSync(directory);
  const rows = Array.from({ length: 300 }, (_, index) => {
    const id = "unrelated-" + index;
    const filePath = path.join(directory, id + ".mp4");
    fs.writeFileSync(filePath, "");
    return { id, filePath, type: "VIDEO", title: id, userId: user.id };
  });
  await db.media.createMany({ data: rows });

  const alias = path.join(directory, "different-alias.mp4");
  const unmockedRealpath = io.realpath;
  const unmockedReaddir = io.readdir;
  let simulatedSymlink = false;
  try {
    fs.symlinkSync(target, alias, "file");
  } catch (error) {
    if (process.platform !== "win32" || !["EACCES", "EPERM"].includes(error.code)) throw error;
    // Windows without symbolic link privileges still exercises candidate resolution.
    simulatedSymlink = true;
    fs.writeFileSync(alias, "");
    t.mock.method(io, "readdir", async (folder, options) => {
      const entries = await unmockedReaddir(folder, options);
      if (!options?.withFileTypes || path.basename(folder) !== path.basename(directory)) return entries;
      const entry = entries.find(item => item.name === path.basename(alias));
      entry.isSymbolicLink = () => true;
      return entries;
    });
  }
  const resolved = [];
  t.mock.method(io, "realpath", async (file, options) => {
    resolved.push(file);
    if (simulatedSymlink && file === alias) return unmockedRealpath(target, options);
    return unmockedRealpath(file, options);
  });
  await db.media.create({ data: { id: "shared-alias", filePath: alias, title: "alias", type: "VIDEO", userId: user.id } });
  assert.equal((await purge("shared-target")).status, 409);
  assert.ok(fs.existsSync(target));
  assert.ok(resolved.includes(alias));
  assert.ok(resolved.includes(directory));
  assert.ok(!resolved.some(file => path.basename(file).startsWith("unrelated-")));

  await db.media.delete({ where: { id: "shared-alias" } });
  t.mock.restoreAll();
  t.mock.method(io, "readdir", async (folder, options) => {
    if (options?.withFileTypes && path.basename(folder) === path.basename(directory)) throw denied();
    return unmockedReaddir(folder, options);
  });
  assert.equal((await purge("shared-target")).status, 503);
  assert.ok(fs.existsSync(target));
  t.mock.restoreAll();
  assert.equal((await purge("shared-target")).status, 200);
  assert.ok(!fs.existsSync(target));
});

test("선택 영구 삭제: 확인 문구가 있어야 하고, 고른 영상을 한 번에 지우되 삭제 당시 파일 정보가 없는 예전 항목은 건너뛴다", async () => {
  const fileA = await trashFixture("bulk-a");
  const fileB = await trashFixture("bulk-b");
  const legacy = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "bulk-legacy.mp4");
  fs.writeFileSync(legacy, "legacy");
  await db.media.create({ data: { id: "bulk-legacy", userId: user.id, title: "bulk-legacy", type: "VIDEO", filePath: legacy, deletedAt: new Date(Date.now() + 60000) } });
  const rows = await db.media.findMany({ where: { id: { in: ["bulk-a", "bulk-b", "bulk-legacy"] } }, select: { id: true, deletedAt: true } });
  const items = rows.map(row => ({ id: row.id, deletedAt: row.deletedAt.toISOString() }));

  assert.equal((await trashApi().DELETE(req({ items }, "DELETE"))).status, 400, "확인 문구 없이는 지우지 않는다");
  assert.equal((await trashApi().DELETE(req({ items: [{ ...items[0], deletedAt: "stale" }, ...items.slice(1)], confirm: "PERMANENT_DELETE" }, "DELETE"))).status, 409);
  assert.equal(await db.media.count({ where: { id: { in: ["bulk-a", "bulk-b", "bulk-legacy"] } } }), 3);

  const response = await trashApi().DELETE(req({ items, confirm: "PERMANENT_DELETE" }, "DELETE"));
  assert.deepEqual(await response.json(), { success: true, deleted: 2, pending: 0, skipped: 1 });
  assert.equal(fs.existsSync(fileA), false);
  assert.equal(fs.existsSync(fileB), false);
  assert.equal(fs.readFileSync(legacy, "utf8"), "legacy", "예전 항목의 파일은 그대로 둔다");
  assert.deepEqual((await db.media.findMany({ where: { id: { startsWith: "bulk-" } }, select: { id: true } })).map(row => row.id), ["bulk-legacy"]);
});

test("다른 PC의 서버와 저장 폴더를 같이 쓰면 영구 삭제(하나·선택)는 목록과 기록만 지우고 파일은 남긴다", async t => {
  await db.settings.create({ data: { key: "SHARED_STORAGE", value: "true" } });
  t.after(() => db.settings.deleteMany({ where: { key: "SHARED_STORAGE" } }));
  const single = await trashFixture("shared-one", true);
  const bulk = await trashFixture("shared-bulk");
  const legacy = path.join(process.env.MEDIA_ARCHIVE_MEDIA_DIR, "shared-legacy.mp4");
  fs.writeFileSync(legacy, "legacy");
  await db.media.create({ data: { id: "shared-legacy", userId: user.id, title: "shared-legacy", type: "VIDEO", filePath: legacy, deletedAt: new Date(Date.now() + 60000) } });

  const one = await purge("shared-one");
  assert.equal(one.status, 200);
  assert.deepEqual(await one.json(), { success: true, pending: false, keptFiles: true });
  assert.equal(fs.readFileSync(single, "utf8"), "original", "다른 서버가 쓰는 원본은 지우지 않는다");
  assert.ok(fs.existsSync(single.slice(0, -4) + ".preview.jpg"), "미리보기도 남긴다");

  const rows = await db.media.findMany({ where: { id: { in: ["shared-bulk", "shared-legacy"] } }, select: { id: true, deletedAt: true } });
  const response = await trashApi().DELETE(req({ items: rows.map(row => ({ id: row.id, deletedAt: row.deletedAt.toISOString() })), confirm: "PERMANENT_DELETE" }, "DELETE"));
  assert.deepEqual(await response.json(), { success: true, deleted: 2, pending: 0, skipped: 0 }, "파일을 건드리지 않으므로 예전 항목도 지울 수 있다");
  assert.equal(fs.readFileSync(bulk, "utf8"), "original");
  assert.equal(fs.readFileSync(legacy, "utf8"), "legacy");
  assert.equal(await db.media.count({ where: { id: { startsWith: "shared-" } } }), 0);
  assert.equal(await db.settings.count({ where: { key: { startsWith: "TRASH_PENDING:shared-" } } }), 0);
});
