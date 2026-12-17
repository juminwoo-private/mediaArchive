const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for background search warmup");
}

test("대량 등록 후 백그라운드 색인 워밍업이 작은 묶음으로 비워지고 동시 검색·트리거·재시작과도 안전하게 동작한다", async t => {
  const folder = mkdtempSync(path.join(tmpdir(), "archive-search-warmup-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);

  const load = () => modules({ "@/lib/prisma": { prisma: db } });
  let instance = load();
  t.after(async () => {
    instance.load?.stop?.();
    await db.$disconnect();
    rmSync(folder, { recursive: true, force: true });
  });

  const searchMod = instance("lib/library-search.ts");
  const { queryLibrary } = instance("lib/library-query.ts");
  const { EMPTY_FILTER } = instance("lib/media-filter.ts");
  instance.load = { stop: searchMod.stopLibrarySearchWarmup };

  // 스키마 및 트리거 초기화
  await searchMod.refreshLibrarySearch();

  await db.person.create({ data: { id: "p-illit", name: "아일릿" } });
  await db.tag.create({ data: { id: "t-live", name: "음악방송" } });

  const firstBatch = Array.from({ length: 95 }, (_, i) => ({
    id: `m-${String(i).padStart(3, "0")}`,
    title: i === 0 ? "아일릿 프로미스 나인 라이브" : `Performance track ${i}`,
    filePath: "",
    type: "VIDEO",
    personId: i === 0 ? "p-illit" : null,
  }));
  await db.media.createMany({ data: firstBatch });
  await db.mediaTag.create({ data: { mediaId: "m-000", tagId: "t-live" } });

  const dirtyBefore = await db.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "LibrarySearchDirty"');
  assert.equal(Number(dirtyBefore[0].c), 95);

  // 작은 묶음(25개)으로 백그라운드 워밍업 실행
  searchMod.scheduleLibrarySearchWarmup({ batchSize: 25, delayMs: 5, yieldMs: 5 });
  await waitFor(async () => {
    const rows = await db.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "LibrarySearchDirty"');
    return Number(rows[0].c) === 0;
  });

  // 한글 초성·별칭(띄어쓰기 무관)·영문 로마자 검색 확인
  const byChoseong = await queryLibrary({ ...EMPTY_FILTER, q: "ㅇㅇㄹ" }, null, 1, 24);
  assert.equal(byChoseong.total, 1);
  assert.equal(byChoseong.items[0].id, "m-000");

  const byAlias = await queryLibrary({ ...EMPTY_FILTER, q: "프로미스나인" }, null, 1, 24);
  assert.equal(byAlias.total, 1);
  assert.equal(byAlias.items[0].id, "m-000");

  // 추가 60건 입력 후 백그라운드 워밍업 + 즉시 검색 동시 실행 -> SQLite 잠금 오류 없이 전체 반영
  const secondBatch = Array.from({ length: 60 }, (_, i) => ({
    id: `m-extra-${i}`,
    title: i === 59 ? "백그라운드 동시 검색 대상" : `Extra track ${i}`,
    filePath: "",
    type: "VIDEO",
    personId: null,
  }));
  await db.media.createMany({ data: secondBatch });
  searchMod.scheduleLibrarySearchWarmup({ batchSize: 20, delayMs: 0, yieldMs: 0 });
  const immediate = await queryLibrary({ ...EMPTY_FILTER, q: "백그라운드" }, null, 1, 24);
  assert.equal(immediate.total, 1);
  assert.equal(immediate.items[0].id, "m-extra-59");

  const dirtyAfterConcurrent = await db.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "LibrarySearchDirty"');
  assert.equal(Number(dirtyAfterConcurrent[0].c), 0);

  // 인물/태그 이름 변경 및 삭제 트리거 + 새 모듈(재시작) 워밍업 확인
  await db.person.update({ where: { id: "p-illit" }, data: { name: "ILLIT 아일릿" } });
  await db.tag.update({ where: { id: "t-live" }, data: { name: "직캠" } });
  await db.media.delete({ where: { id: "m-extra-0" } });

  searchMod.stopLibrarySearchWarmup();
  const restarted = load();
  const restartedSearch = restarted("lib/library-search.ts");
  const { queryLibrary: restartedQuery } = restarted("lib/library-query.ts");
  instance.load = { stop: restartedSearch.stopLibrarySearchWarmup };

  restartedSearch.scheduleLibrarySearchWarmup({ batchSize: 10, delayMs: 5, yieldMs: 5 });
  await waitFor(async () => {
    const rows = await db.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "LibrarySearchDirty"');
    return Number(rows[0].c) === 0;
  });

  const renamedTag = await restartedQuery({ ...EMPTY_FILTER, q: "직캠" }, null, 1, 24);
  assert.equal(renamedTag.total, 1);
  assert.equal(renamedTag.items[0].id, "m-000");

  const deletedField = await db.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "LibrarySearchField" WHERE mediaId='m-extra-0'`);
  assert.equal(Number(deletedField[0].c), 0);
});
