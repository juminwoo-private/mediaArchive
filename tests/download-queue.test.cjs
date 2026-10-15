/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
// 다운로드 대기열: 맨 앞으로, 일시정지·다시 시작, 여러 개 다시 받기(기존 영상 파일 바꾸기)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const { PrismaClient } = require("@prisma/client");
const root = path.resolve(__dirname, "..");

function modules(stubs) {
  const cache = new Map();
  const load = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.paths = module.paths;
    mod.require = request => {
      if (Object.hasOwn(stubs, request)) return stubs[request];
      if (request.startsWith("@/")) return load(path.resolve(root, request.slice(2) + ".ts"));
      if (request.startsWith(".")) return load(path.resolve(path.dirname(filename), request + ".ts"));
      return require(request);
    };
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
    return mod.exports;
  };
  return filename => load(path.resolve(root, filename));
}

const owner = { id: "owner", username: "owner", role: "USER" };
const other = { id: "other", username: "other", role: "USER" };
let db, tempDir, queue, bulk;
const downloads = [];
const replaced = [];
let releaseDownload = () => {};

const jobStatus = async id => (await db.downloadJob.findUnique({ where: { id } })).status;
async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.fail("시간 안에 끝나지 않았습니다");
}
const addJob = (id, createdAt, extra = {}) =>
  db.downloadJob.create({ data: { id, url: `https://example.com/${id}`, quality: "best", options: "{}", status: "QUEUED", createdAt: new Date(createdAt), ...extra } });

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-queue-"));
  db = new PrismaClient({ datasources: { db: { url: `file:${path.join(tempDir, "test.db").replace(/\\/g, "/")}` } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8", cwd: root });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  for (const value of [owner, other]) await db.user.create({ data: { ...value, password: "test" } });
  for (const [id, userId, sourceUrl] of [["mine", owner.id, "https://example.com/mine"], ["no-source", owner.id, null], ["pending", owner.id, "https://example.com/pending"], ["others", other.id, "https://example.com/others"]]) {
    await db.media.create({ data: { id, title: id, userId, type: "VIDEO", filePath: `/media/${id}.mp4`, sourceUrl } });
  }

  const mediaDb = {
    replaceMediaFile: async (media, result) => { replaced.push([media.id, result.filePath]); return media; },
    findDuplicateMedia: async () => null,
    createMediaWithRelations: async data => db.media.create({ data: { title: data.title, type: "VIDEO", filePath: data.filePath, sourceUrl: data.sourceUrl } }),
  };
  queue = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/media-db": mediaDb,
    "@/lib/media-files": { resolveMediaPath: p => p },
    "@/lib/media-probe": { probeMediaInfo: async () => ({}) },
    "@/lib/downloader": {
      DownloadCanceledError: class extends Error {},
      // 테스트가 releaseDownload()를 부를 때까지 받는 중으로 머문다
      downloadMedia: url => new Promise(resolve => { downloads.push(url); releaseDownload = () => resolve({ filePath: `/media/new-${downloads.length}.mp4`, title: url, chapters: [{ label: "인트로", startSec: 0, endSec: 10 }] }); }),
    },
  })("lib/download-queue.ts");
  bulk = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => owner, unauthorized: () => Response.json({}, { status: 401 }), notFound: () => Response.json({}, { status: 404 }), canEditMedia: (u, m) => m.userId === u.id },
    "@/lib/media-db": mediaDb,
    "@/lib/media-files": { deleteMediaFiles: () => {} },
    "@/lib/download-queue": { kickQueue: () => {} },
  })("app/api/media/bulk/route.ts");
});

test.after(async () => {
  await db?.$disconnect();
  if (tempDir && tempDir.startsWith(path.join(os.tmpdir(), "media-queue-"))) fs.rmSync(tempDir, { recursive: true, force: true });
});

test("맨 앞으로: 대기 중인 작업만 가장 이른 대기 작업보다 앞으로 옮긴다", async () => {
  await addJob("q1", "2026-01-01T00:00:01Z");
  await addJob("q2", "2026-01-01T00:00:02Z");
  await addJob("q3", "2026-01-01T00:00:03Z");
  await addJob("done", "2026-01-01T00:00:00Z", { status: "DONE" });
  assert.equal(await queue.moveJobToFront("q3"), true);
  const order = await db.downloadJob.findMany({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(order.map(j => j.id), ["q3", "q1", "q2"]);
  assert.equal(await queue.moveJobToFront("q3"), true); // 이미 맨 앞이면 그대로
  assert.equal(await queue.moveJobToFront("done"), false);
  assert.equal(await queue.moveJobToFront("없는 작업"), false);
});

test("일시정지: 지금 받는 작업은 끝까지 받고 다음 작업은 시작하지 않으며, 다시 시작하면 이어서 받는다", async () => {
  queue.kickQueue();
  await waitFor(() => downloads.length === 1);
  assert.equal(downloads[0], "https://example.com/q3");
  queue.setQueuePaused(true);
  assert.equal(queue.isQueuePaused(), true);
  releaseDownload();
  await waitFor(async () => (await jobStatus("q3")) === "DONE");
  // 받은 영상에 원본 챕터를 함께 저장한다
  const q3Media = (await db.downloadJob.findUnique({ where: { id: "q3" } })).mediaId;
  assert.deepEqual((await db.mediaMarker.findMany({ where: { mediaId: q3Media } })).map(m => [m.kind, m.label]), [["chapter", "인트로"]]);
  await new Promise(r => setTimeout(r, 50));
  queue.kickQueue(); // 멈춘 동안에는 새로 깨워도 시작하지 않는다
  await new Promise(r => setTimeout(r, 50));
  assert.equal(downloads.length, 1);
  assert.equal(await jobStatus("q1"), "QUEUED");

  queue.setQueuePaused(false);
  await waitFor(() => downloads.length === 2);
  queue.setQueuePaused(true); // q1까지만 받고 멈춘다
  releaseDownload();
  await waitFor(async () => (await jobStatus("q1")) === "DONE");
  assert.equal(await jobStatus("q2"), "QUEUED");
  await db.downloadJob.deleteMany({});
});

test("여러 개 다시 받기: 수정 권한·원본 주소가 있고 대기 중이 아닌 영상만 넣고, 대기열은 기존 영상 파일을 바꾼다", async () => {
  await addJob("already", "2026-01-02T00:00:00Z", { url: "https://example.com/pending" });
  const res = await bulk.POST(new Request("http://local/api", { method: "POST", body: JSON.stringify({ ids: ["mine", "no-source", "pending", "others"], action: "redownload", value: "이상한 화질" }) }));
  assert.deepEqual(await res.json(), { applied: 1, skipped: 3 });
  const job = await db.downloadJob.findFirst({ where: { url: "https://example.com/mine" } });
  assert.equal(job.quality, "best");
  assert.deepEqual(JSON.parse(job.options), { replaceMediaId: "mine" });

  await db.downloadJob.delete({ where: { id: "already" } });
  const mediaCount = await db.media.count();
  queue.setQueuePaused(false);
  await waitFor(() => downloads.length === 3);
  releaseDownload();
  await waitFor(async () => (await jobStatus(job.id)) === "DONE");
  assert.deepEqual(replaced, [["mine", "/media/new-3.mp4"]]);
  assert.equal(await db.media.count(), mediaCount); // 새 영상을 만들지 않는다
});
