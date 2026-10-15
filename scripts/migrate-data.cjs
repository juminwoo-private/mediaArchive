/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");

async function migrateData({ root, databaseUrl, destination, mediaSource, whisperSource }) {
  root = path.resolve(root); destination = path.resolve(destination);
  if (!databaseUrl?.startsWith("file:")) throw new Error("SQLite DB 설정을 확인해 주세요.");
  const source = path.resolve(root, "prisma", databaseUrl.slice(5));
  const target = path.join(destination, "library.db");
  if (!fs.existsSync(source)) throw new Error("기존 DB가 없습니다.");
  if (fs.existsSync(target)) throw new Error("대상 DB가 이미 있습니다. 덮어쓰지 않았습니다.");
  const db = new PrismaClient({ datasources: { db: { url: "file:" + source.replaceAll("\\", "/") } } });
  const stage = path.join(destination, "migration-" + randomUUID() + ".db");
  try {
    if (await db.downloadJob.count({ where: { status: { in: ["QUEUED", "RUNNING"] } } })) throw new Error("진행 중 다운로드를 먼저 완료하거나 취소해 주세요.");
    fs.mkdirSync(destination, { recursive: true });
    await db.$executeRawUnsafe("VACUUM INTO '" + stage.replaceAll("\\", "/").replaceAll("'", "''") + "'");
  } finally { await db.$disconnect(); }
  const copy = new PrismaClient({ datasources: { db: { url: "file:" + stage.replaceAll("\\", "/") } } });
  try {
    const sourceMedia = fs.realpathSync(mediaSource || path.join(root, "public", "media"));
    const targetMedia = path.join(destination, "media");
    if (fs.existsSync(targetMedia)) throw new Error("대상 미디어 폴더가 이미 있습니다. 덮어쓰지 않았습니다.");
    fs.cpSync(sourceMedia, targetMedia, { recursive: true, dereference: true, errorOnExist: true, force: false });
    const relativePath = value => {
      if (!value || value.startsWith("http") || value.startsWith("/media/")) return value;
      const relative = path.relative(sourceMedia, path.resolve(value));
      return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? "/media/" + relative.replaceAll("\\", "/") : value;
    };
    await copy.$transaction(async tx => {
      for (const m of await tx.media.findMany({ select: { id: true, filePath: true, thumbnailPath: true } })) {
        await tx.media.update({ where: { id: m.id }, data: { filePath: relativePath(m.filePath), thumbnailPath: relativePath(m.thumbnailPath) } });
      }
      for (const p of await tx.person.findMany({ select: { id: true, profileImage: true } })) {
        if (p.profileImage) await tx.person.update({ where: { id: p.id }, data: { profileImage: relativePath(p.profileImage) } });
      }
      const setting = await tx.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } });
      if (setting?.value && path.resolve(setting.value).toLowerCase() === sourceMedia.toLowerCase()) await tx.settings.update({ where: { key: "DOWNLOAD_PATH" }, data: { value: targetMedia } });
    }, { timeout: 60_000 });
    const check = await copy.$queryRawUnsafe("PRAGMA integrity_check");
    if (check.some(row => Object.values(row)[0] !== "ok")) throw new Error("DB 무결성 검사 실패. 기존 DB는 변경하지 않았습니다.");
    const counts = { users: await copy.user.count(), media: await copy.media.count(), watchProgress: await copy.watchProgress.count() };
    if (whisperSource && fs.existsSync(whisperSource)) fs.cpSync(whisperSource, path.join(destination, "tools", "whisper"), { recursive: true, errorOnExist: true, force: false });
    await copy.$disconnect();
    fs.renameSync(stage, target);
    fs.mkdirSync(path.join(destination, "backups"), { recursive: true });
    fs.copyFileSync(target, path.join(destination, "backups", "before-first-start.db"), fs.constants.COPYFILE_EXCL);
    return { database: target, mediaDirectory: targetMedia, counts };
  } finally { await copy.$disconnect(); }
}

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  require("@next/env").loadEnvConfig(root, true);
  const destination = process.argv[2];
  if (!destination) throw new Error("Usage: node scripts/migrate-data.cjs D:/MediaArchiveData (stop the server first)");
  migrateData({ root, databaseUrl: process.env.DATABASE_URL, destination, mediaSource: process.env.MEDIA_ARCHIVE_MEDIA_DIR, whisperSource: process.env.WHISPER_DIR })
    .then(result => console.log(JSON.stringify(result, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { migrateData };
