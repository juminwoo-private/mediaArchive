const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { modules } = require("./helpers.cjs");
const vm = require("node:vm");

test("Windows PID reuse does not keep an expired server lease alive", () => {
  function check({ output = "200", error, killError, expiresAt = 100 } = {}) {
    let inspected = false;
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../scripts/lease-process.cjs"), "utf8"), {
      module: mod, Date: { now: () => 1000 },
      process: { platform: "win32", kill() { if (killError) throw { code: killError }; } },
      require: () => ({ execFileSync() { inspected = true; if (error) throw new Error("Unavailable"); return output; } }),
    });
    return { alive: mod.exports.leaseProcessAlive(1234, expiresAt), inspected };
  }
  assert.equal(check().alive, false, "A new process created after lease expiry is a different process");
  assert.equal(check({ output: "50" }).alive, true, "An old live server stays protected even after lease expiry");
  assert.equal(check({ error: true }).alive, true, "Inspection failure must not unlock a potentially live server");
  assert.equal(check({ output: "invalid" }).alive, true);
  assert.equal(check({ output: "missing" }).alive, false);
  assert.equal(check({ killError: "ESRCH" }).alive, false);
  assert.equal(check({ error: true, killError: "EPERM" }).alive, true);
  assert.deepEqual(check({ expiresAt: 2000 }), { alive: true, inspected: false });
});

test("데이터 경로 설정은 코드 폴더와 독립적이며 기존 기본 경로도 유지한다", () => {
  const saved = { ...process.env };
  try {
    delete process.env.MEDIA_ARCHIVE_DATA_DIR; delete process.env.MEDIA_ARCHIVE_MEDIA_DIR;
    const runtime = modules()("lib/runtime-paths.ts");
    assert.equal(runtime.mediaDirectory(), path.join(process.cwd(), "public", "media"));
    process.env.MEDIA_ARCHIVE_DATA_DIR = path.join(os.tmpdir(), "archive-data");
    process.env.DATABASE_URL = "file:" + path.join(process.env.MEDIA_ARCHIVE_DATA_DIR, "library.db");
    assert.equal(runtime.mediaDirectory(), path.join(process.env.MEDIA_ARCHIVE_DATA_DIR, "media"));
    const files = modules()("lib/media-files.ts");
    assert.equal(files.resolveMediaPath("/media/persons/photo.jpg"), path.join(process.env.MEDIA_ARCHIVE_DATA_DIR, "media", "persons", "photo.jpg"));
    assert.equal(files.resolveDatabasePath(), path.join(process.env.MEDIA_ARCHIVE_DATA_DIR, "library.db"));
  } finally { for (const key of ["MEDIA_ARCHIVE_DATA_DIR", "MEDIA_ARCHIVE_MEDIA_DIR", "DATABASE_URL"]) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } }
});

test("별도 DB 연결이 동시에 시작해도 단 하나만 소유하며 종료된 작업자만 인계한다", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-lease-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  const other = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  try {
    const { claimServerLease } = modules({ "@/lib/prisma": { prisma: db } })("lib/server-runtime.ts");
    const id = owner => ({ owner, pid: 1, host: "test", root: owner, port: "3000" });
    const claims = await Promise.allSettled([claimServerLease(db, id("one"), 1000, () => true), claimServerLease(other, id("two"), 1000, () => true)]);
    assert.equal(claims.filter(c => c.status === "fulfilled").length, 1);
    assert.equal(claims.filter(c => c.status === "rejected").length, 1);
    await assert.rejects(claimServerLease(other, id("third"), 100000, () => true), /이미 실행 중/);
    await claimServerLease(other, id("replacement"), 100000, () => false);
    assert.equal((await db.$queryRawUnsafe('SELECT owner FROM "RuntimeLease"'))[0].owner, "replacement");
  } finally { await db.$disconnect(); await other.$disconnect(); fs.rmSync(folder, { recursive: true, force: true }); }
});

test("번역과 영상 변환 작업이 겹치지 않으며 한 작업 실패 후 다음 작업이 실행된다", async () => {
  const { scheduleWork, backgroundWorkStatus } = modules()("lib/background-work.ts");
  let active = 0, maxActive = 0;
  const work = async fail => { active++; maxActive = Math.max(maxActive, active); await new Promise(r => setTimeout(r, 10)); active--; if (fail) throw new Error("expected"); return 1; };
  const result = await Promise.allSettled([scheduleWork("test-one", "번역", () => work(true)), scheduleWork("test-two", "변환", () => work(false))]);
  assert.equal(maxActive, 1); assert.equal(result[0].status, "rejected"); assert.equal(result[1].status, "fulfilled");
  assert.equal(backgroundWorkStatus().find(j => j.id === "test-two").state, "done");
});
