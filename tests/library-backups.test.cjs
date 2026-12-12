const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { modules } = require("./helpers.cjs");

test("오래된 백업은 최근 14개만 남기고 지우며 처음 시작 전 백업은 남긴다", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-backups-"));
  const saved = process.env.MEDIA_ARCHIVE_DATA_DIR;
  process.env.MEDIA_ARCHIVE_DATA_DIR = folder;
  try {
    const dir = path.join(folder, "backups"); fs.mkdirSync(dir);
    const names = Array.from({ length: 20 }, (_, i) => `library-2026-11-${String(i + 1).padStart(2, "0")}T05-00-00-000Z-0000000${i % 10}.db`);
    for (const name of [...names, "before-first-start.db", "memo.txt"]) fs.writeFileSync(path.join(dir, name), "x");
    const backups = modules({ "@/lib/prisma": { prisma: {} } })("lib/library-backups.ts");
    const removed = backups.pruneLibraryBackups();
    assert.deepEqual(removed.sort(), names.slice(0, 6));
    const left = fs.readdirSync(dir).sort();
    assert.deepEqual(left, [...names.slice(6), "before-first-start.db", "memo.txt"].sort());
    assert.deepEqual(backups.backupsToPrune(names.slice(0, 3)), []);
    assert.deepEqual(backups.backupsToPrune([...names, "library-before-restore-123.db"], 19), [names[0]]);
    assert.deepEqual(backups.backupsToPrune(names, 0), []);
  } finally {
    if (saved === undefined) delete process.env.MEDIA_ARCHIVE_DATA_DIR; else process.env.MEDIA_ARCHIVE_DATA_DIR = saved;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("검증에 실패한 DB는 복원 후보에 올리지 않으며 기존 백업을 보존한다", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-invalid-"));
  try {
    const prior = path.join(folder, "library-before-restore-123.db");
    fs.writeFileSync(prior, "safe");
    const backups = modules({
      "@/lib/runtime-paths": { backupDirectory: () => folder },
      "@/lib/prisma": { prisma: { $executeRawUnsafe: async sql => {
        const file = sql.split("INTO '")[1].slice(0, -1).replaceAll("''", "'");
        fs.writeFileSync(file, "invalid");
      } } },
    })("lib/library-backups.ts");
    await assert.rejects(backups.createLibraryBackup());
    assert.deepEqual(fs.readdirSync(folder), [path.basename(prior)]);
    assert.equal(fs.readFileSync(prior, "utf8"), "safe");
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
