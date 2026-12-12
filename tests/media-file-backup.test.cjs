const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const { modules } = require("./helpers.cjs");

test("파일 백업은 등록된 로컬 파일을 증분 복사하고 원본 삭제 뒤에도 사본과 복원 경로를 남긴다", async t => {
  const tempRoot = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(tempRoot, "archive-file-backup-"));
  t.after(async () => {
    assert.equal(path.dirname(root), tempRoot);
    await fs.rm(root, { recursive: true, force: true });
  });
  const mediaDir = path.join(root, "media");
  const destination = path.join(root, "backup");
  await fs.mkdir(mediaDir);
  await fs.mkdir(destination);
  const video = path.join(mediaDir, "한글 영상.mp4");
  const subtitle = path.join(mediaDir, "한글 영상.ko.vtt");
  const profile = path.join(mediaDir, "photo.jpg");
  await Promise.all([fs.writeFile(video, "original"), fs.writeFile(subtitle, "WEBVTT"), fs.writeFile(profile, "photo")]);
  const settings = new Map();
  let user = { role: "USER" };
  let deleted = false;
  const prisma = {
    media: {
      count: async () => 1,
      findMany: async () => deleted ? [{ filePath: "", thumbnailPath: "https://example.com/photo.jpg" }]
        : [{ filePath: video, thumbnailPath: "https://example.com/photo.jpg" }],
    },
    person: { findMany: async () => [{ profileImage: "/media/photo.jpg" }] },
    settings: {
      findMany: async () => [...settings].map(([key, value]) => ({ key, value })),
      upsert: async ({ create: { key, value } }) => settings.set(key, value),
    },
  };
  const load = modules({
    "@/lib/prisma": { prisma },
    "@/lib/api-auth": { getSessionUser: async () => user, forbidden: error => Response.json({ error }, { status: 403 }) },
    "@/lib/media-storage": { downloadDirectory: async () => mediaDir, isNetworkPath: value => /^[\\/]{2}/.test(value), writableFolderProblem: async () => null },
    "@/lib/runtime-paths": { mediaDirectory: () => mediaDir, dataDirectory: () => path.join(root, "data") },
    "@/lib/backup-volume": { sameBackupDisk: () => async () => false },
  });
  const api = load("app/api/library/file-backup/route.ts");
  const put = folder => api.PUT(new Request("http://localhost", { method: "PUT", body: JSON.stringify({ destination: folder }) }));
  const completed = async () => {
    for (let i = 0; i < 200; i++) {
      const info = await (await api.GET()).json();
      if (!info.running) return info;
      await delay(10);
    }
    assert.fail("파일 백업이 끝나지 않았습니다.");
  };
  assert.equal((await api.GET()).status, 403);
  assert.equal((await put(destination)).status, 403);
  user = { role: "ADMIN", secretMode: false };
  assert.equal((await put(destination)).status, 403);
  user.secretMode = true;
  const { configureMediaBackup } = load("lib/media-backup-service.ts");
  await assert.rejects(configureMediaBackup(mediaDir), /원본 저장 위치/);
  assert.equal((await put(mediaDir)).status, 400);
  assert.equal((await put(destination)).status, 200);
  const first = await completed();
  assert.ok(first.lastSuccess);
  assert.deepEqual(first.progress, { total: 3, pending: 0, copied: 3, failed: 0, unreadableFolders: 0 });
  const moved = `${first.backupFolder}-offline`;
  await fs.rename(first.backupFolder, moved);
  assert.equal((await api.POST()).status, 202);
  const offline = await completed();
  assert.equal(offline.lastSuccess, first.lastSuccess);
  assert.equal(offline.progress, null);
  assert.ok(offline.error);
  await assert.rejects(fs.stat(first.backupFolder), { code: "ENOENT" });
  await fs.rename(moved, first.backupFolder);

  const manifest = async () => JSON.parse(await fs.readFile(path.join(first.backupFolder, "manifest.json"), "utf8")).files;
  const saved = (entries, source) => path.join(first.backupFolder, Object.values(entries).find(entry => entry.originalPath === source).backupPath);
  const originalCopy = saved(await manifest(), video);
  assert.equal(await fs.readFile(originalCopy, "utf8"), "original");
  assert.equal((await api.POST()).status, 202);
  assert.equal((await completed()).progress.copied, 0);

  await fs.writeFile(video, "new content");
  assert.equal((await api.POST()).status, 202);
  assert.equal((await completed()).progress.copied, 1);
  const newCopy = saved(await manifest(), video);
  assert.notEqual(newCopy, originalCopy);
  assert.equal(await fs.readFile(newCopy, "utf8"), "new content");
  const updated = Object.values(await manifest()).find(entry => entry.originalPath === video);
  assert.equal(path.join(first.backupFolder, updated.previousCopies[0].backupPath), originalCopy);

  await fs.unlink(video);
  assert.equal((await api.POST()).status, 202);
  const missing = await completed();
  assert.equal(missing.progress.pending, 1);
  assert.ok(missing.error);
  deleted = true;
  assert.equal((await api.POST()).status, 202);
  assert.equal((await completed()).progress.pending, 0);
  assert.equal(saved(await manifest(), video), newCopy);
  assert.equal(await fs.readFile(originalCopy, "utf8"), "original");
  assert.equal(await fs.readFile(newCopy, "utf8"), "new content");
});

test("같은 저장 볼륨의 다른 폴더도 미디어 백업 대상으로 거절한다", async () => {
  const { sameBackupDisk } = modules({ "@/lib/prisma": { prisma: {} } })("lib/backup-volume.ts");
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), "archive-backup-volume-"));
  const source = path.join(root, "source"), destination = path.join(root, "destination");
  await fs.mkdir(source);
  await fs.mkdir(destination);
  try {
    assert.equal(await sameBackupDisk(destination)(source), true);
  } finally {
    await fs.rmdir(source);
    await fs.rmdir(destination);
    await fs.rmdir(root);
  }
});

test("Windows에서는 볼륨 문자가 달라도 같은 물리 디스크로 매핑되면 백업 대상으로 거절한다", { skip: process.platform !== "win32" }, async () => {
  const { promisify } = require("node:util");
  const execFile = () => {};
  execFile[promisify.custom] = async () => ({ stdout: "0\tC:\\\r\n0\tD:\\\r\n1\tE:\\\r\n" });
  const { sameBackupDisk } = modules({
    "node:child_process": { execFile }, "node:fs/promises": { stat: async file => ({ dev: file.charCodeAt(0) }) },
    "@/lib/media-storage": { isNetworkPath: () => false },
  })("lib/backup-volume.ts");
  const onSameDisk = sameBackupDisk("C:\\backup");
  assert.equal(await onSameDisk("D:\\videos"), true);
  assert.equal(await onSameDisk("E:\\videos"), false);
});
