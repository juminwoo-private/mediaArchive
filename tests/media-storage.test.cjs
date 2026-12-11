// NAS 저장 폴더: 경로 일괄 변경, 쓰기 검사, 연결 확인 시간 제한, 연결이 끊겼을 때 대기열이 실패시키지 않고 기다리기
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

let db, tempDir;
const backups = [];
// 경로 바꾸기 미리 세기 때 "새 경로에 있다"고 볼 파일 (가짜 NAS 주소라 실제 확인 대신)
const existingFiles = new Set();

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-storage-"));
  db = new PrismaClient({ datasources: { db: { url: `file:${path.join(tempDir, "test.db").replace(/\\/g, "/")}` } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8", cwd: root });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
});

test.after(async () => {
  await db?.$disconnect();
  if (tempDir && tempDir.startsWith(path.join(os.tmpdir(), "media-storage-"))) fs.rmSync(tempDir, { recursive: true, force: true });
});

const relocate = () => modules({
  "@/lib/prisma": { prisma: db },
  "@/lib/library-backups": { createLibraryBackup: async () => { backups.push(Date.now()); return { name: "backup-test.db" }; } },
  "@/lib/media-storage": { fileExistsSoon: async file => existingFiles.has(file) },
})("lib/media-relocate.ts");

const storage = (stubs = {}) => modules({
  "@/lib/prisma": { prisma: db },
  "@/lib/media-files": { PUBLIC_MEDIA_DIR: path.join(tempDir, "public-media") },
  ...stubs,
})("lib/media-storage.ts");

test("경로 바꾸기: 폴더 경계·대소문자·슬래시를 맞추고, 다른 폴더는 건드리지 않는다", () => {
  const { relocatePath } = relocate();
  const old = "\\\\192.168.0.10\\media";
  assert.equal(relocatePath("\\\\192.168.0.10\\media\\a.mp4", old, "\\\\NAS\\media"), path.join("\\\\NAS\\media", "a.mp4"));
  assert.equal(relocatePath("\\\\192.168.0.10\\MEDIA\\sub\\b.mp4", old + "\\", "\\\\NAS\\media\\"), path.join("\\\\NAS\\media", "sub", "b.mp4"));
  assert.equal(relocatePath("//192.168.0.10/media/c.jpg", old, "\\\\NAS\\media"), path.join("\\\\NAS\\media", "c.jpg"));
  assert.equal(relocatePath("\\\\192.168.0.10\\media2\\d.mp4", old, "\\\\NAS\\media"), null); // media ≠ media2
  assert.equal(relocatePath("/media/e.mp4", old, "\\\\NAS\\media"), null);
  assert.equal(relocatePath("D:\\Local\\f.mp4", old, "\\\\NAS\\media"), null);
  assert.equal(relocatePath(null, old, "\\\\NAS\\media"), null);
  assert.equal(relocatePath(old, old, "\\\\NAS\\media"), null); // 폴더 자체는 영상 경로가 아니다
});

test("경로 바꾸기: 미리 세기만 하면 바꾸지 않고, 적용하면 백업 후 숨김·휴지통 영상까지 영상·썸네일을 함께 바꾼다", async () => {
  const { relocateMediaPaths } = relocate();
  const old = "\\\\192.168.0.10\\media";
  const rows = [
    { id: "plain", filePath: `${old}\\plain.mp4`, thumbnailPath: "/media/plain.jpg" },
    { id: "hidden", filePath: `${old}\\hidden.mp4`, thumbnailPath: `${old}\\hidden.jpg`, isHidden: true },
    { id: "trashed", filePath: `${old}\\trashed.mp4`, thumbnailPath: null, deletedAt: new Date() },
    { id: "local", filePath: "D:\\Local\\local.mp4", thumbnailPath: null },
    { id: "default", filePath: "/media/default.mp4", thumbnailPath: "/media/default.jpg" },
  ];
  for (const row of rows) await db.media.create({ data: { title: row.id, type: "VIDEO", ...row } });

  // 새 경로에서 파일을 하나도 못 찾으면 화면이 "그대로 두기"를 권한다 (파일을 옮기지 않고 로컬→NAS로 바꾼 경우)
  assert.deepEqual(await relocateMediaPaths(old, "\\\\NAS\\media", false), { count: 3, sampled: 3, found: 0 });
  existingFiles.add(path.join("\\\\NAS\\media", "plain.mp4"));
  assert.deepEqual(await relocateMediaPaths(old, "\\\\NAS\\media", false), { count: 3, sampled: 3, found: 1 });
  assert.equal((await db.media.findUnique({ where: { id: "plain" } })).filePath, `${old}\\plain.mp4`);
  assert.equal(backups.length, 0);

  assert.deepEqual(await relocateMediaPaths(old, "\\\\NAS\\media", true), { count: 3, backup: "backup-test.db" });
  assert.equal(backups.length, 1);
  const after = Object.fromEntries((await db.media.findMany()).map(m => [m.id, [m.filePath, m.thumbnailPath]]));
  assert.deepEqual(after.plain, [path.join("\\\\NAS\\media", "plain.mp4"), "/media/plain.jpg"]);
  assert.deepEqual(after.hidden, [path.join("\\\\NAS\\media", "hidden.mp4"), path.join("\\\\NAS\\media", "hidden.jpg")]);
  assert.deepEqual(after.trashed, [path.join("\\\\NAS\\media", "trashed.mp4"), null]);
  assert.deepEqual(after.local, ["D:\\Local\\local.mp4", null]);
  assert.deepEqual(after.default, ["/media/default.mp4", "/media/default.jpg"]);

  assert.deepEqual(await relocateMediaPaths(old, "\\\\NAS\\media", true), { count: 0, backup: null }); // 바꿀 것이 없으면 백업도 하지 않는다
  assert.equal(backups.length, 1);
});

test("쓰기 검사: 쓸 수 있는 폴더는 통과하고 검사 파일을 남기지 않으며, 없는 폴더·파일 경로는 이유를 알린다", async () => {
  const { writableFolderProblem } = storage();
  const folder = fs.mkdtempSync(path.join(tempDir, "writable-"));
  assert.equal(await writableFolderProblem(folder), null);
  assert.deepEqual(fs.readdirSync(folder), []);
  assert.match(await writableFolderProblem(path.join(tempDir, "없는-폴더")), /폴더가 없거나/);
  const file = path.join(folder, "file.txt");
  fs.writeFileSync(file, "x");
  assert.match(await writableFolderProblem(file), /파일 경로/);
});

test("연결 확인: 응답 없는 네트워크 폴더는 3초 안에 '닿지 않음'으로 끝나고, 결과를 잠시 기억한다", async () => {
  let calls = 0;
  const hangingFs = { ...fs, promises: { ...fs.promises, stat: () => { calls++; return new Promise(() => {}); } } };
  const { isFolderReachable } = storage({ fs: hangingFs });
  const started = Date.now();
  assert.equal(await isFolderReachable("\\\\offline-nas\\media"), false);
  assert.ok(Date.now() - started < 4000);
  assert.equal(await isFolderReachable("\\\\OFFLINE-NAS\\media"), false); // 같은 폴더는 다시 기다리지 않는다
  assert.equal(calls, 1);
});

test("대기열: 저장 폴더에 닿지 않으면 작업을 실패시키지 않고 대기에 두며, 같은 작업을 헛돌며 다시 집지 않는다", async () => {
  await db.settings.upsert({ where: { key: "DOWNLOAD_PATH" }, update: { value: "\\\\offline-nas\\media" }, create: { key: "DOWNLOAD_PATH", value: "\\\\offline-nas\\media" } });
  await db.downloadJob.create({ data: { id: "wait", url: "https://example.com/wait", quality: "best", options: "{}", status: "QUEUED" } });
  let stats = 0;
  const offlineFs = { ...fs, promises: { ...fs.promises, stat: async () => { stats++; throw Object.assign(new Error("offline"), { code: "ENOENT" }); } } };
  const storageModule = storage({ fs: offlineFs });
  let downloads = 0;
  const queue = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/media-storage": storageModule,
    "@/lib/media-db": { findDuplicateMedia: async () => null },
    "@/lib/media-files": { resolveMediaPath: p => p, deleteMediaFiles: () => {} },
    "@/lib/media-probe": { probeMediaInfo: async () => ({}) },
    "@/lib/downloader": { DownloadCanceledError: class extends Error {}, downloadMedia: async () => { downloads++; throw new storageModule.StorageUnavailableError("\\\\offline-nas\\media"); } },
  })("lib/download-queue.ts");

  queue.kickQueue();
  for (let i = 0; i < 100 && !queue.queueStorageProblem(); i++) await new Promise(r => setTimeout(r, 10));
  await new Promise(r => setTimeout(r, 100));
  assert.match(queue.queueStorageProblem(), /저장 폴더에 연결할 수 없습니다/);
  const job = await db.downloadJob.findUnique({ where: { id: "wait" } });
  assert.equal(job.status, "QUEUED");
  assert.equal(job.error, null);
  assert.equal(downloads, 0); // 시작 전에 확인해 다운로드를 시도하지 않는다
  assert.equal(stats, 1); // 한 번 확인한 뒤 루프를 빠져나와 다시 확인하지 않는다

  // 받던 중에 끊겨도(다운로더가 알림) 실패가 아니라 대기로 돌린다
  const queueAfterCheck = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/media-storage": { ...storageModule, downloadStorageProblem: async () => null },
    "@/lib/media-db": { findDuplicateMedia: async () => null },
    "@/lib/media-files": { resolveMediaPath: p => p, deleteMediaFiles: () => {} },
    "@/lib/media-probe": { probeMediaInfo: async () => ({}) },
    "@/lib/downloader": { DownloadCanceledError: class extends Error {}, downloadMedia: async () => { downloads++; throw new storageModule.StorageUnavailableError("\\\\offline-nas\\media"); } },
  })("lib/download-queue.ts");
  await db.downloadJob.update({ where: { id: "wait" }, data: { status: "QUEUED" } });
  // 대기열 상태는 globalThis에 하나라 앞 모듈의 대기 상태를 비우고 시작한다
  const shared = globalThis.__downloadQueue;
  clearTimeout(shared.storageRetry);
  shared.storageRetry = undefined;
  shared.storageProblem = null;
  queueAfterCheck.kickQueue();
  for (let i = 0; i < 100 && !queueAfterCheck.queueStorageProblem(); i++) await new Promise(r => setTimeout(r, 10));
  await new Promise(r => setTimeout(r, 100));
  const requeued = await db.downloadJob.findUnique({ where: { id: "wait" } });
  assert.equal(requeued.status, "QUEUED");
  assert.equal(requeued.error, null);
  assert.equal(downloads, 1); // 한 번 시도하고 멈춘다 (헛돌지 않음)
  clearTimeout(shared.storageRetry);
  shared.storageRetry = undefined;
});

test("네트워크 경로 구분: NAS 공유 폴더만 짧게 확인하고, 로컬 폴더는 없어도 기다리지 않는다(다운로드가 만든다)", async () => {
  const { isNetworkPath } = storage();
  assert.equal(isNetworkPath("\\\\NAS\\media"), true);
  assert.equal(isNetworkPath("//100.1.2.3/media"), true);
  assert.equal(isNetworkPath("D:\\Videos\\Archive"), false);
  assert.equal(isNetworkPath("/media/a.mp4"), false);
  const missingLocal = path.join(tempDir, "아직-없는-폴더");
  await db.settings.upsert({ where: { key: "DOWNLOAD_PATH" }, update: { value: missingLocal }, create: { key: "DOWNLOAD_PATH", value: missingLocal } });
  assert.equal(await storage().downloadStorageProblem(), null);
});

test("설정: NAS 공유 폴더 자체(끝에 \\ 포함)는 드라이브 전체로 보지 않고, D:\\ 같은 드라이브 전체는 막는다", async () => {
  const writes = [];
  const api = modules({
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => null, upsert: async args => writes.push(args) } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ role: "ADMIN" }), forbidden: () => Response.json({}, { status: 403 }) },
    "@/lib/media-storage": { ...storage(), writableFolderProblem: async () => null },
  })("app/api/settings/route.ts");
  const post = value => api.POST(new Request("http://local/api/settings", { method: "POST", body: JSON.stringify({ DOWNLOAD_PATH: value }) }));
  assert.equal((await post("\\\\NAS\\media\\")).status, 200);
  assert.equal((await post("\\\\NAS\\media")).status, 200);
  assert.equal((await post("D:\\")).status, 400);
  assert.equal(writes.length, 2);
});
