const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

test("JWT_SECRET 미설정·레거시 값일 때 데이터 폴더에 영구 난수 키를 생성해 서명·검증한다", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-jwt-"));
  const prevSecret = process.env.JWT_SECRET;
  const prevDataDir = process.env.MEDIA_ARCHIVE_DATA_DIR;
  const g = globalThis;
  const prevGlobal = g.__mediaArchiveJwtSecret;

  t.after(() => {
    g.__mediaArchiveJwtSecret = prevGlobal;
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
    if (prevDataDir === undefined) delete process.env.MEDIA_ARCHIVE_DATA_DIR;
    else process.env.MEDIA_ARCHIVE_DATA_DIR = prevDataDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  delete g.__mediaArchiveJwtSecret;
  process.env.JWT_SECRET = "super_secret_key_for_local_dev";
  process.env.MEDIA_ARCHIVE_DATA_DIR = tmp;

  const sessionMod = modules({
    "next/headers": { cookies: async () => new Map() },
  })("lib/session.ts");

  const secret = sessionMod.resolveJwtSecret();
  assert.notEqual(secret, "super_secret_key_for_local_dev");
  assert.ok(secret.length >= 64);

  const keyFile = path.join(tmp, "jwt-secret.key");
  assert.equal(fs.existsSync(keyFile), true);
  assert.equal(fs.readFileSync(keyFile, "utf8").trim(), secret);

  const token = await sessionMod.encrypt({ id: "u1", role: "USER" });
  const verified = await sessionMod.decrypt(token);
  assert.equal(verified.id, "u1");
});

test("purgeTrash 롤백 시 fs.link가 ENOTSUP로 실패해도 fs.rename 폴백으로 원본 파일을 복구한다", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-trash-enotsup-"));
  const mediaDir = path.join(tmp, "media");
  fs.mkdirSync(mediaDir, { recursive: true });
  const prevMedia = process.env.MEDIA_ARCHIVE_MEDIA_DIR;
  process.env.MEDIA_ARCHIVE_MEDIA_DIR = mediaDir;

  const videoPath = path.join(mediaDir, "clip.mp4");
  fs.writeFileSync(videoPath, "precious-video-bytes");

  let settingsValue = null;
  const fakePrisma = {
    settings: {
      create: async ({ data }) => { settingsValue = data.value; return data; },
      findUnique: async () => (settingsValue ? { key: "TRASH_PENDING:m1", value: settingsValue } : null),
      deleteMany: async () => { settingsValue = null; return { count: 1 }; },
    },
    media: {
      findMany: async () => [],
    },
    person: {
      findMany: async () => [],
    },
    downloadJob: { count: async () => 0 },
    $transaction: async fn => {
      const tx = {
        media: { deleteMany: async () => ({ count: 1 }), findMany: async () => [] },
        person: { findMany: async () => [] },
        downloadJob: { count: async () => 0, deleteMany: async () => ({ count: 0 }) },
        $queryRaw: async () => [],
        comment: { deleteMany: async () => ({ count: 0 }) },
        favorite: { deleteMany: async () => ({ count: 0 }) },
        playlistItem: { deleteMany: async () => ({ count: 0 }) },
        watchProgress: { deleteMany: async () => ({ count: 0 }) },
        settings: {
          deleteMany: async () => ({ count: 0 }),
          update: async () => { throw new Error("tx abort after rename"); },
        },
        playlist: { findMany: async () => [] },
      };
      return fn(tx);
    },
  };

  let linkAttempts = 0;
  const noLinkFsPromises = {
    ...fsp,
    link: async () => {
      linkAttempts++;
      const err = new Error("Operation not supported");
      err.code = "ENOTSUP";
      throw err;
    },
  };

  t.after(() => {
    if (prevMedia === undefined) delete process.env.MEDIA_ARCHIVE_MEDIA_DIR;
    else process.env.MEDIA_ARCHIVE_MEDIA_DIR = prevMedia;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const { inspectTrash, purgeTrash } = modules({
    "@/lib/prisma": { prisma: fakePrisma },
    "@/lib/media-files": {
      PUBLIC_MEDIA_DIR: mediaDir,
      mediaDeletionPaths: m => (m.filePath ? [m.filePath] : []),
      findSubtitleFiles: () => [],
      lowQualityPath: p => p + ".720p.mp4",
      previewImagePath: p => p + ".preview.jpg",
      autoSubtitleStatePath: p => p + ".auto-subtitles.json",
      resolveMediaPath: p => p,
    },
    "@/lib/allowed-paths": {
      allowedMediaRoots: async () => [fs.realpathSync(mediaDir)],
      canonicalMediaPath: p => p,
    },
    "@/lib/media-storage": { probeFileSystem: p => p, probeListing: p => p, sharesStorage: async () => false },
    "node:fs/promises": noLinkFsPromises,
  })("lib/trash-files.ts");

  const mediaEntry = { id: "m1", userId: "u1", filePath: videoPath, thumbnailPath: null, isHidden: false, deletedAt: new Date() };
  const preview = await inspectTrash(mediaEntry);

  await assert.rejects(
    purgeTrash(mediaEntry, preview.summary.token),
    /tx abort after rename/,
  );
  assert.equal(linkAttempts, 1);
  assert.equal(fs.existsSync(videoPath), true);
  assert.equal(fs.readFileSync(videoPath, "utf8"), "precious-video-bytes");
  assert.equal(fs.readdirSync(mediaDir).some(name => name.endsWith(".pending")), false);
});

test("restore-library는 라이브 DB가 손상(SQLITE_CORRUPT)돼도 복원을 완료하고 sidecar·staging 파일을 정리한다", async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-restore-corrupt-"));
  const prevDataDir = process.env.MEDIA_ARCHIVE_DATA_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.MEDIA_ARCHIVE_DATA_DIR = tmp;
  const liveDbPath = path.join(tmp, "live.db");
  const cleanSourcePath = path.join(tmp, "clean.db");
  process.env.DATABASE_URL = "file:" + liveDbPath.replaceAll("\\", "/");

  const sql = execFileSync(
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"],
    { encoding: "utf8" },
  );
  const cleanDb = new PrismaClient({ datasources: { db: { url: "file:" + cleanSourcePath.replaceAll("\\", "/") } } });
  for (const stmt of sql.split(";").map(s => s.trim()).filter(Boolean)) await cleanDb.$executeRawUnsafe(stmt);
  await cleanDb.user.create({ data: { id: "u1", username: "admin", password: "pw", role: "ADMIN" } });
  await cleanDb.settings.create({ data: { key: "restored-marker", value: "healthy" } });
  await cleanDb.$disconnect();

  // 손상된 live DB + 잔여 WAL 시뮬레이션
  fs.writeFileSync(liveDbPath, Buffer.concat([Buffer.from("SQLite format 3\u0000"), Buffer.alloc(4096, 0xff)]));
  fs.writeFileSync(liveDbPath + "-wal", Buffer.alloc(128, 0xaa));

  t.after(() => {
    if (prevDataDir === undefined) delete process.env.MEDIA_ARCHIVE_DATA_DIR;
    else process.env.MEDIA_ARCHIVE_DATA_DIR = prevDataDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  delete require.cache[require.resolve("../scripts/restore-library.cjs")];
  const restore = require("../scripts/restore-library.cjs");
  const staged = await restore.stageRestore(fs.readFileSync(cleanSourcePath));
  await restore.queueRestore(staged.id);
  const applied = await restore.applyPendingRestore();
  assert.equal(applied, true);

  const reopened = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const marker = await reopened.settings.findUnique({ where: { key: "restored-marker" } });
  await reopened.$disconnect();
  assert.equal(marker?.value, "healthy");
  assert.equal(fs.existsSync(path.join(tmp, "backups", "restore-staging", staged.id + ".db")), false);
  assert.equal(fs.existsSync(liveDbPath + "-wal"), false);
  assert.ok(fs.readdirSync(path.join(tmp, "backups")).some(n => n.startsWith("library-before-restore-")));
});

test("PATCH /api/media/[id]는 내부망·javascript sourceUrl을 차단하고 fetch-chapters는 비관리자를 403 차단한다", async () => {
  const user = { id: "u1", username: "u1", role: "USER" };
  const route = modules({
    "@/lib/prisma": {
      prisma: {
        media: {
          findFirst: async () => ({ id: "m1", userId: "u1", filePath: "/media/x.mp4", thumbnailPath: null, isHidden: false }),
        },
        $transaction: async () => ({ id: "m1" }),
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => user },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/trash-files": { moveToTrash: async () => new Date() },
    "@/lib/imported-subtitles": { archiveImportedSubtitles: async () => {} },
    "@/lib/media-db": { replaceTags: async () => {}, resolvePersonId: async () => null },
    "@/lib/lyrics": { validateLyricsInput: () => null },
    "@/lib/allowed-paths": { validateMediaFilePath: async () => null },
  })("app/api/media/[id]/route.ts");

  for (const badUrl of ["http://127.0.0.1:8080/secret", "javascript:alert(1)", "file:///etc/passwd"]) {
    const res = await route.PATCH(
      new Request("http://local/api", { method: "PATCH", body: JSON.stringify({ sourceUrl: badUrl }) }),
      { params: Promise.resolve({ id: "m1" }) },
    );
    assert.equal(res.status, 400, `차단 실패: ${badUrl}`);
  }

  const chapters = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => user,
      unauthorized: () => Response.json({ error: "unauth" }, { status: 401 }),
      forbidden: msg => Response.json({ error: msg }, { status: 403 }),
      isAdmin: u => u?.role === "ADMIN",
    },
    "@/lib/chapter-backfill": {
      getChapterBackfillStatus: () => ({ running: false, total: 0, checked: 0, found: 0, failed: 0 }),
      startChapterBackfill: async () => true,
    },
  })("app/api/library/fetch-chapters/route.ts");

  assert.equal((await chapters.GET()).status, 403);
  assert.equal((await chapters.POST()).status, 403);
});

test("타인 다운로드 작업 제어(403) 및 비인증 FFmpeg(low-quality/preview) 요청(401)을 차단한다", async () => {
  const otherUser = { id: "u2", username: "u2", role: "USER" };
  const dlId = modules({
    "@/lib/prisma": {
      prisma: {
        downloadJob: { findUnique: async () => ({ id: "j1", userId: "admin", mediaId: null, url: "https://example.com/a", status: "QUEUED", options: "{}" }) },
        media: { findMany: async () => [] },
      },
    },
    "@/lib/api-auth": {
      getSessionUser: async () => otherUser,
      canEditMedia: () => false,
      unauthorized: () => Response.json({}, { status: 401 }),
      forbidden: () => Response.json({}, { status: 403 }),
      notFound: () => Response.json({}, { status: 404 }),
    },
    "@/lib/download-queue": { cancelJob: async () => false, kickQueue: () => {}, moveJobToFront: async () => false },
    "@/lib/media-visibility": { canViewMedia: () => true, visibleMediaWhere: () => ({}) },
  })("app/api/downloads/[id]/route.ts");

  const ctx = { params: Promise.resolve({ id: "j1" }) };
  assert.equal((await dlId.DELETE(new Request("http://local", { method: "DELETE" }), ctx)).status, 403);
  assert.equal((await dlId.PATCH(new Request("http://local", { method: "PATCH" }), ctx)).status, 403);

  const lq = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ id: "m1", filePath: "/media/x.mp4" }) } } },
    "@/lib/api-auth": {
      getSessionUser: async () => null,
      unauthorized: () => Response.json({}, { status: 401 }),
      notFound: () => Response.json({}, { status: 404 }),
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-transcode": { requestLowQuality: () => "pending" },
    "@/lib/allowed-paths": { inspectAllowedMediaPath: async () => async () => ({ kind: "available", path: "/media/x.mp4" }) },
  })("app/api/media/[id]/low-quality/route.ts");

  const pv = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ id: "m1", filePath: "/media/x.mp4", durationSec: 10 }) } } },
    "@/lib/api-auth": {
      getSessionUser: async () => null,
      unauthorized: () => Response.json({}, { status: 401 }),
      notFound: () => Response.json({}, { status: 404 }),
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-preview": { requestPreview: () => "pending" },
    "@/lib/allowed-paths": { inspectAllowedMediaPath: async () => async () => ({ kind: "available", path: "/media/x.mp4" }) },
  })("app/api/media/[id]/preview/route.ts");

  assert.equal((await lq.POST(new Request("http://local", { method: "POST" }), { params: Promise.resolve({ id: "m1" }) })).status, 401);
  assert.equal((await pv.POST(new Request("http://local", { method: "POST" }), { params: Promise.resolve({ id: "m1" }) })).status, 401);
});
