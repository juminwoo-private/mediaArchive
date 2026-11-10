/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { copyLocalLibrary } = require("../scripts/copy-local-library.cjs");
const { preparePackageSearch, invalidatePackageSearch } = require("../scripts/package-search-index.cjs");

test("package schema update handles runtime search triggers without changing the source library", async () => {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tempRoot, "media-package-search-"));
  const sourcePath = path.join(root, "prisma", "dev.db");
  const destination = path.join(root, "package", "dev.db");
  const schema = path.resolve(__dirname, "../prisma/schema.prisma");
  const url = filename => `file:${filename.replaceAll("\\", "/")}`;
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.closeSync(fs.openSync(sourcePath, "w"));
  const source = new PrismaClient({ datasources: { db: { url: url(sourcePath) } } });
  const copy = new PrismaClient({ datasources: { db: { url: url(destination) } } });
  try {
    const push = dbPath => execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "db", "push", "--schema", schema, "--skip-generate"], { env: { ...process.env, DATABASE_URL: url(dbPath) }, windowsHide: true, stdio: "pipe" });
    push(sourcePath);
    const media = await source.media.create({ data: { title: "검색 영상", filePath: "/media/video.mp4", type: "VIDEO" } });
    await source.$executeRawUnsafe('DROP TABLE "LibrarySearchField"');
    await source.$executeRawUnsafe('CREATE TABLE "LibrarySearchField" (mediaId TEXT NOT NULL, slot INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(mediaId,slot), FOREIGN KEY(mediaId) REFERENCES "Media"(id) ON DELETE CASCADE)');
    await source.$executeRawUnsafe('INSERT INTO "LibrarySearchField" VALUES (?, 0, ?)', media.id, "검색 영상");
    await source.$executeRawUnsafe('CREATE TRIGGER "library_search_media_delete" AFTER DELETE ON Media BEGIN DELETE FROM LibrarySearchField WHERE mediaId=OLD.id; DELETE FROM LibrarySearchDirty WHERE mediaId=OLD.id; END');
    await copyLocalLibrary({ root, databaseUrl: url(sourcePath), destination, snapshotOnly: true });
    await preparePackageSearch(destination);
    push(destination);
    await invalidatePackageSearch(destination);
    assert.equal(await copy.media.count(), 1);
    assert.equal(await copy.librarySearchDirty.count(), 1);
    assert.equal((await source.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='trigger' AND name='library_search_media_delete'")).length, 1);
    assert.equal(await source.librarySearchField.count(), 1);
  } finally {
    await source.$disconnect(); await copy.$disconnect();
    assert.equal(path.dirname(root), tempRoot);
    assert.ok(path.basename(root).startsWith("media-package-search-"));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("local package preserves a WAL library and connects original files without changing the source", async () => {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tempRoot, "media-local-library-"));
  const sourcePath = path.join(root, "prisma/dev.db");
  const destination = path.join(root, "package's folder/dev.db");
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
  fs.closeSync(fs.openSync(sourcePath, "w"));
  const schema = path.join(root, "prisma/schema.prisma");
  fs.copyFileSync(path.resolve(__dirname, "../prisma/schema.prisma"), schema);
  const url = filename => `file:${filename.replaceAll("\\", "/")}`;
  const source = new PrismaClient({ datasources: { db: { url: url(sourcePath) } } });
  const copied = new PrismaClient({ datasources: { db: { url: url(destination) } } });
  try {
    execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "db", "push", "--schema", schema, "--skip-generate"], {
      env: { ...process.env, DATABASE_URL: url(sourcePath) }, windowsHide: true, stdio: "pipe",
    });
    await source.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    await source.$queryRawUnsafe("PRAGMA wal_autocheckpoint=0");
    const user = await source.user.create({ data: { username: "existing-user", password: "existing-password-hash", role: "ADMIN" } });
    const local = await source.media.create({ data: {
      title: "이어보던 영상", filePath: "/media/영상.mp4", thumbnailPath: "/media/영상.webp", type: "VIDEO", userId: user.id, isHidden: true, lyrics: "[00:01.00]가사", lyricsOffsetMs: 500,
    } });
    const externalPath = path.join(root, "external/another.mp4");
    const external = await source.media.create({ data: {
      title: "외부 폴더 영상", filePath: externalPath, thumbnailPath: "https://example.com/thumb.jpg", type: "VIDEO", userId: user.id,
    } });
    await source.watchProgress.create({ data: { userId: user.id, mediaId: local.id, position: 123, duration: 600 } });
    await source.favorite.create({ data: { userId: user.id, mediaId: local.id } });
    const playlist = await source.playlist.create({ data: { name: "내 목록", userId: user.id, items: { create: { mediaId: local.id, position: 2 } } } });
    await source.comment.create({ data: { content: "기존 댓글", userId: user.id, mediaId: local.id } });
    await source.downloadJob.create({ data: { url: "https://example.com/video", quality: "best", options: "{}", status: "RUNNING" } });
    assert.ok(fs.statSync(`${sourcePath}-wal`).size > 0, "Fixture must contain committed WAL writes");

    assert.deepEqual(await copyLocalLibrary({ root, databaseUrl: "file:./dev.db", destination }), { mediaCount: 2 });
    assert.deepEqual(await copied.user.findMany(), await source.user.findMany());
    assert.deepEqual(await copied.watchProgress.findMany(), await source.watchProgress.findMany());
    assert.deepEqual(await copied.favorite.findMany(), await source.favorite.findMany());
    assert.deepEqual(await copied.comment.findMany(), await source.comment.findMany());
    assert.deepEqual(await copied.playlist.findUnique({ where: { id: playlist.id }, include: { items: true } }), await source.playlist.findUnique({ where: { id: playlist.id }, include: { items: true } }));
    const item = await copied.media.findUnique({ where: { id: local.id } });
    assert.equal(item.filePath, path.join(root, "public/media/영상.mp4"));
    assert.equal(item.thumbnailPath, path.join(root, "public/media/영상.webp"));
    assert.equal(item.isHidden, true);
    assert.equal(item.lyrics, local.lyrics);
    assert.equal(item.lyricsOffsetMs, 500);
    assert.deepEqual(await copied.media.findUnique({ where: { id: external.id } }), external);
    assert.equal((await source.media.findUnique({ where: { id: local.id } })).filePath, "/media/영상.mp4");
    assert.equal((await copied.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } })).value, path.join(root, "public/media"));
    assert.equal(await source.settings.count(), 0);
    assert.equal((await copied.downloadJob.findFirst()).status, "CANCELED");
    assert.equal((await source.downloadJob.findFirst()).status, "RUNNING");
    const backupPath = path.join(root, "exact-backup.db");
    await copyLocalLibrary({ root, databaseUrl: url(sourcePath), destination: backupPath, snapshotOnly: true });
    const backup = new PrismaClient({ datasources: { db: { url: url(backupPath) } } });
    try {
      assert.deepEqual(await backup.media.findMany(), await source.media.findMany());
      assert.deepEqual(await backup.settings.findMany(), await source.settings.findMany());
      assert.deepEqual(await backup.downloadJob.findMany(), await source.downloadJob.findMany());
      assert.deepEqual(await backup.watchProgress.findMany(), await source.watchProgress.findMany());
    } finally { await backup.$disconnect(); }
    const busyDestination = path.join(root, "busy-backup.db");
    await assert.rejects(copyLocalLibrary({ root, databaseUrl: url(sourcePath), destination: busyDestination, snapshotOnly: true, requireIdle: true }), /active downloads/);
    assert.equal(fs.existsSync(busyDestination), false);
    await assert.rejects(copyLocalLibrary({ root, databaseUrl: url(sourcePath), destination: sourcePath }), /source database/);
    await assert.rejects(copyLocalLibrary({ root, databaseUrl: url(sourcePath), destination }), /already exists/);
    await assert.rejects(copyLocalLibrary({ root, databaseUrl: "file:./missing.db", destination: path.join(root, "missing-copy.db") }), /does not exist/);
    assert.equal(fs.existsSync(path.join(root, "prisma/missing.db")), false);

    await source.settings.create({ data: { key: "DOWNLOAD_PATH", value: "external" } });
    const secondDestination = path.join(root, "second.db");
    await copyLocalLibrary({ root, databaseUrl: url(sourcePath), destination: secondDestination });
    const second = new PrismaClient({ datasources: { db: { url: url(secondDestination) } } });
    try {
      assert.equal((await second.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } })).value, path.join(root, "external"));
    } finally { await second.$disconnect(); }
  } finally {
    await source.$disconnect();
    await copied.$disconnect();
    assert.equal(path.dirname(root), tempRoot);
    assert.ok(path.basename(root).startsWith("media-local-library-"));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
