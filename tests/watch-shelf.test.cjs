const assert = require("node:assert/strict");
const test = require("node:test");
const { DatabaseSync } = process.getBuiltinModule?.("node:sqlite") ?? {};
const { modules } = require("./helpers.cjs");

test("이어보기 숨김은 진행률을 보존하고 새 재생이나 해당 숨김의 실행 취소로만 풀린다", { skip: !DatabaseSync }, async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "Media" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "WatchProgress" ("userId" TEXT, "mediaId" TEXT, "position" INT);
    INSERT INTO "User" VALUES ('u1'), ('u2');
    INSERT INTO "Media" VALUES ('m1');
    INSERT INTO "WatchProgress" VALUES ('u1', 'm1', 60);`);
  const prisma = {
    $executeRaw: async (sql, ...params) => db.prepare(sql.join("?")).run(...params),
    $queryRaw: async (sql, ...params) => db.prepare(sql.join("?")).all(...params),
  };
  const shelf = modules({ "@/lib/prisma": { prisma } })("lib/watch-shelf");
  const startedBeforeHide = Date.now();
  const original = await shelf.hideContinueItem("u1", "m1");
  const newest = await shelf.hideContinueItem("u1", "m1");

  await shelf.restoreContinueItem("u1", "m1", original);
  await shelf.clearContinueDismissal(prisma, "u1", "m1", startedBeforeHide);
  assert.deepEqual(await shelf.getContinueDismissals("u1"), ["m1"]);
  assert.deepEqual(await shelf.getContinueDismissals("u2"), []);
  assert.equal(db.prepare('SELECT "position" FROM "WatchProgress"').get().position, 60);

  await shelf.restoreContinueItem("u2", "m1", newest);
  assert.deepEqual(await shelf.getContinueDismissals("u1"), ["m1"]);
  await shelf.restoreContinueItem("u1", "m1", newest);
  assert.deepEqual(await shelf.getContinueDismissals("u1"), []);

  await shelf.hideContinueItem("u1", "m1");
  const hiddenAt = db.prepare('SELECT "dismissedAt" FROM "ContinueDismissal"').get().dismissedAt;
  await shelf.clearContinueDismissal(prisma, "u1", "m1", hiddenAt + 1);
  assert.deepEqual(await shelf.getContinueDismissals("u1"), []);

  await shelf.setWatchLater("u1", "m1", true);
  await shelf.setWatchLater("u1", "m1", true);
  await shelf.setWatchLater("u2", "m1", true);
  assert.equal(await shelf.getWatchLaterAutoRemove("u1"), false);
  await shelf.removeCompletedFromWatchLater(prisma, "u1", "m1");
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "WatchLater"').get().count, 2);
  await shelf.setWatchLaterAutoRemove("u1", true);
  await shelf.removeCompletedFromWatchLater(prisma, "u1", "m1");
  assert.equal(db.prepare('SELECT "userId" FROM "WatchLater"').get().userId, "u2");
});
