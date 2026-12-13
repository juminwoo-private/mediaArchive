const fs = require("node:fs");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { PrismaClient } = require("@prisma/client");
const { leaseProcessAlive } = require("./lease-process.cjs");
// Runtime paths can point outside the app. They must not be traced into the standalone build.
const dataDir = () => path.resolve(/* turbopackIgnore: true */ process.env.MEDIA_ARCHIVE_DATA_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "prisma"));
const restoreDir = () => path.join(dataDir(), "backups", "restore-staging");
const markerPath = () => path.join(dataDir(), "restore-request.json");
const databasePath = () => {
  if (!process.env.DATABASE_URL?.startsWith("file:")) throw new Error("SQLite DB 경로가 필요합니다");
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), "prisma", process.env.DATABASE_URL.slice(5));
};
async function digest(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
const client = file => new PrismaClient({ datasources: { db: { url: "file:" + file.replaceAll("\\", "/") } } });

async function inspectDatabase(file) {
  if (!fs.existsSync(file)) throw new Error("복원 파일이 없습니다");
  const db = client(file);
  try {
    const check = await db.$queryRawUnsafe("PRAGMA integrity_check");
    if (check.some(row => Object.values(row)[0] !== "ok")) throw new Error("DB 무결성 검사에 실패했습니다");
    const tables = await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'");
    for (const name of ["User", "Media", "Settings", "WatchProgress"]) if (!tables.some(t => t.name === name)) throw new Error("호환되는 Media Archive DB가 아닙니다");
    const foreignKeys = await db.$queryRawUnsafe("PRAGMA foreign_key_check");
    if (foreignKeys.length) throw new Error("복원 DB의 관계 정보가 손상되었습니다");
    const counts = {};
    for (const name of ["User", "Media", "Person", "WatchProgress", "Playlist"]) {
      if (tables.some(t => t.name === name)) counts[name] = Number((await db.$queryRawUnsafe('SELECT COUNT(*) AS n FROM "' + name + '"'))[0].n);
    }
    return counts;
  } finally { await db.$disconnect(); }
}

async function stageRestoreFile(write) {
  const id = crypto.randomUUID();
  await fs.promises.mkdir(restoreDir(), { recursive: true });
  const file = path.join(restoreDir(), id + ".db");
  try {
    await write(file);
    const handle = await fs.promises.open(file, "r");
    let size;
    try {
      size = (await handle.stat()).size;
      const header = Buffer.alloc(16);
      await handle.read(header, 0, header.length, 0);
      if (size < 100 || header.toString("binary") !== "SQLite format 3\u0000") throw new Error("SQLite DB 백업 파일을 선택하세요");
    } finally { await handle.close(); }
    return { id, counts: await inspectDatabase(file), bytes: size };
  } catch (error) {
    await fs.promises.rm(file, { force: true });
    throw error;
  }
}

async function stageRestore(bytes) {
  return stageRestoreFile(file => fs.promises.writeFile(file, bytes, { flag: "wx", mode: 0o600 }));
}

async function stageRestoreStream(body) {
  if (!body) throw new Error("SQLite DB 백업 파일을 선택하세요");
  return stageRestoreFile(file => pipeline(Readable.fromWeb(body), fs.createWriteStream(file, { flags: "wx", mode: 0o600 })));
}

async function queueRestore(id) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new Error("복원 파일을 다시 검사해 주세요");
  const file = path.join(restoreDir(), id + ".db");
  const counts = await inspectDatabase(file);
  const request = { id, hash: await digest(file), requestedAt: new Date().toISOString() };
  fs.mkdirSync(dataDir(), { recursive: true });
  const temp = markerPath() + ".tmp"; fs.writeFileSync(temp, JSON.stringify(request)); fs.renameSync(temp, markerPath());
  return { pending: true, counts };
}

const SIDECARS = ["-wal", "-shm", "-journal"];
function removeSidecars(basePath) {
  for (const suffix of SIDECARS) fs.rmSync(basePath + suffix, { force: true });
}

async function applyPendingRestore() {
  if (!fs.existsSync(markerPath())) return false;
  const request = JSON.parse(fs.readFileSync(markerPath(), "utf8"));
  if (!/^[0-9a-f-]{36}$/.test(request.id)) throw new Error("복원 요청이 손상되었습니다");
  const staged = path.join(restoreDir(), request.id + ".db");
  if (await digest(staged) !== request.hash) throw new Error("검사 후 복원 파일이 변경되었습니다");
  await inspectDatabase(staged);
  const target = databasePath();
  const backup = path.join(dataDir(), "backups", "library-before-restore-" + Date.now() + ".db");
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  const db = client(target);
  let liveBackedUp = false;
  try {
    const tables = await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE name='RuntimeLease'");
    if (tables.length) {
      const lease = (await db.$queryRawUnsafe("SELECT * FROM RuntimeLease WHERE id='server'"))[0];
      let active = Boolean(lease && lease.host !== os.hostname() && lease.expiresAt > Date.now());
      if (lease?.host === os.hostname()) active = leaseProcessAlive(lease.pid, lease.expiresAt);
      if (active) throw new Error("기존 서버를 완전히 종료한 뒤 복원해 주세요");
    }
    await db.$executeRawUnsafe("VACUUM INTO '" + backup.replaceAll("\\", "/").replaceAll("'", "''") + "'");
    await db.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
    liveBackedUp = true;
  } catch (error) {
    if (error && error.message === "기존 서버를 완전히 종료한 뒤 복원해 주세요") throw error;
    console.warn("[restore] VACUUM INTO 실패로 원본 DB 파일 복사로 대체합니다:", error?.message || error);
  } finally {
    await db.$disconnect();
  }
  if (!liveBackedUp && fs.existsSync(target)) {
    fs.copyFileSync(target, backup);
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(/* turbopackIgnore: true */ target + suffix)) fs.copyFileSync(target + suffix, backup + suffix);
    }
  }

  // 스테이징 사본에서 RuntimeLease 제거 및 체크포인트를 완료한 뒤 원자적 rename으로 교체한다.
  const incoming = target + ".incoming-" + Date.now();
  const retired = target + ".before-restore-" + Date.now();
  let retiredMoved = false;
  try {
    await fs.promises.copyFile(staged, incoming, fs.constants.COPYFILE_EXCL);
    const restored = client(incoming);
    try {
      const leases = await restored.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE name='RuntimeLease'");
      if (leases.length) await restored.$executeRawUnsafe("DELETE FROM RuntimeLease");
      await restored.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      await restored.$disconnect();
    }
    removeSidecars(incoming);

    if (fs.existsSync(target)) {
      fs.renameSync(target, retired);
      retiredMoved = true;
    }
    removeSidecars(target);
    fs.renameSync(incoming, target);
    fs.renameSync(markerPath(), markerPath() + ".applied-" + Date.now());
    fs.rmSync(staged, { force: true });
  } catch (error) {
    removeSidecars(incoming);
    if (fs.existsSync(incoming)) fs.rmSync(incoming, { force: true });
    removeSidecars(target);
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
    if (retiredMoved && fs.existsSync(retired)) fs.renameSync(retired, target);
    throw error;
  }
  console.log("라이브러리를 복원했습니다. 복원 전 백업: " + backup);
  return true;
}
module.exports = { inspectDatabase, stageRestore, stageRestoreStream, queueRestore, applyPendingRestore, markerPath };
