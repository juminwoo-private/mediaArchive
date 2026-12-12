const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("보관함 연대기는 한국 시간 월 경계와 촬영일 우선 순위를 맞춘다", () => {
  const { archiveRange, archivePeriods } = modules()("lib/archive-month.ts");
  const dec = archiveRange("2026-12");
  assert.equal(dec.lt.toISOString(), "2026-12-31T15:00:00.000Z");
  assert.equal(archiveRange("2026-13"), null);
  assert.equal(archiveRange("2026-1"), null);
  assert.deepEqual(archivePeriods([
    { recordedAt: null, createdAt: dec.lt }, { recordedAt: dec.gte, createdAt: dec.lt },
    { recordedAt: null, createdAt: new Date(dec.lt.getTime()-1) },
  ]), [{ month: "2026-12", count: 2 }, { month: "2027-01", count: 1 }]);
});

test("연대기 조회는 로그인, 월 형식, 공개 범위를 검사하고 서버 경로를 반환하지 않는다", async () => {
  let user = null;
  const load = modules({
    "@/lib/api-auth": { getSessionUser: async () => user, unauthorized: () => new Response(null, { status: 401 }) },
    "@/lib/prisma": { prisma: { media: { findMany: async options => {
      assert.equal(options.where.personId, "artist");
      assert.equal(options.skip, 12);
      assert.equal(options.where.AND.AND[1].isHidden, false);
      return [{ id: "known", thumbnailPath: "D:/secret/image.jpg", filePath: "D:/secret/source.mp4" }];
    } } } },
  });
  const { GET } = load("app/api/discover/timeline/route.ts");
  const url = "http://localhost/api/discover/timeline?person=artist&page=1&month=";
  assert.equal((await GET(new Request(url+"2026-01"))).status,401);
  user = { id: "a", role: "USER" };
  assert.equal((await GET(new Request(url+"2026-00"))).status,400);
  const response = await GET(new Request(url+"2026-01"));
  assert.doesNotMatch(await response.text(), /secret/);
});

test("작업 센터는 권한 밖 영상과 오류 경로를 숨기고 관리자의 실패 작업만 다시 시작한다", async () => {
  let user = { id: "a", role: "USER" };
  let retries = 0;
  const load = modules({
    "@/lib/api-auth": { getSessionUser: async () => user, forbidden: () => new Response(null, { status: 403 }) },
    "@/lib/media-preview": { requestPreview: (_,retry) => { assert.equal(retry,true); retries++; return "pending"; } },
    "@/lib/media-transcode": {}, "@/lib/music-charts": {},
    "@/lib/media-backup-service": { getMediaBackupStatus: async () => ({ destination: "secret/path" }) },
    "@/lib/prisma": { prisma: { media: {
      findMany: async ({ where }) => {
        if (user.role === "USER") assert.equal(where.userId, user.id);
        return [{ id: "visible", title: "보이는 영상" }];
      },
      findFirst: async ({ where }) => where.id === "visible" ? { id: "visible" } : null,
    } } },
  });
  const { observeWork } = load("lib/background-work.ts");
  for (const id of ["preview:visible", "cover:hidden", "reconnect:example"]) {
    await assert.rejects(observeWork(id, "작업", async () => { throw Error("secret/path"); }));
  }
  await assert.rejects(observeWork("trash:a:private:secret", "영구 삭제", async () => { throw Error("secret/path"); }));
  await assert.rejects(observeWork("database:backup", "DB 무결성 검사", async () => {
    throw Object.assign(Error("secret/path"), { code: "ENOSPC" });
  }));
  const { GET, POST } = load("app/api/work-center/route.ts");
  const request = id => new Request("http://localhost/api/work-center", {method:"POST",body:JSON.stringify({id})});
  const tasks = await (await GET()).json();
  assert.deepEqual(tasks.map(t => t.id), ["preview:visible"]);
  assert.equal(tasks[0].retry, undefined);
  assert.equal((await POST(request("preview:visible"))).status,403);
  user = {id:"admin",role:"ADMIN"};
  const report = await (await GET()).text();
  assert.doesNotMatch(report,/secret|hidden/);
  assert.match(report,/reconnect/);
  assert.match(report,/ENOSPC/);
  user.secretMode = true;
  assert.ok((await (await GET()).json()).some(item => item.label === "영구 삭제" && item.href === "/settings#trash"));
  assert.equal((await POST(request("cover:hidden"))).status,409);
  assert.equal((await POST(request("preview:visible"))).status,200);
  assert.equal(retries,1);
});

test("장면 반복 표시는 탐색 점프와 한 구간의 연속 재생을 구별한다", () => {
  const { replayProgress } = modules()("lib/use-scene-replays.ts");
  const begin = { time: 0, seconds: 0, counted: false };
  const once = replayProgress(begin,1.6,5);
  assert.equal(once.counted,true);
  assert.equal(replayProgress(once,3,5).counted,true);
  assert.equal(replayProgress(once,4.9,5).counted,false);
  assert.equal(replayProgress(once,0,5).counted,false);
  assert.equal(replayProgress(once,45,5).counted,false);
});
