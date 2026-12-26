const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

test("IPv4-mapped IPv6(16진수 정규화 포함) 및 fe80::/10 링크-로컬 SSRF 주소를 차단한다", () => {
  const { validateExternalMediaUrl } = modules()("lib/url-safety.ts");
  const { isPrivateAddress } = modules()("lib/outfit-search.ts");

  for (const blocked of [
    "http://[::ffff:127.0.0.1]:3000/secret",
    "https://[::ffff:169.254.169.254]/latest/meta-data",
    "http://[::ffff:10.0.0.1]/admin",
    "http://[::ffff:192.168.1.5]/nas",
    "http://[fe80::1]/",
    "http://[fe90::1]/",
    "http://[fea0::1]/",
    "http://[febf::1]/",
  ]) {
    assert.equal(validateExternalMediaUrl(blocked).ok, false, `차단되어야 함: ${blocked}`);
  }
  assert.equal(validateExternalMediaUrl("https://[::ffff:8.8.8.8]/video.mp4").ok, true);

  assert.equal(isPrivateAddress("::ffff:7f00:1"), true);
  assert.equal(isPrivateAddress("::ffff:a9fe:a9fe"), true);
  assert.equal(isPrivateAddress("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateAddress("fe90::1"), true);
  assert.equal(isPrivateAddress("febf::1"), true);
  assert.equal(isPrivateAddress("::ffff:0808:0808"), false);
});

test("leaseProcessAlive는 Docker 재시작 등으로 자기 자신의 PID가 잠금에 적혀 있으면 false를 반환한다", () => {
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../scripts/lease-process.cjs"), "utf8"), {
    module: mod,
    Date: { now: () => 1000 },
    process: { pid: 1, platform: "linux", kill() {} },
    require: () => ({ execFileSync() { throw new Error("not needed"); } }),
  });
  assert.equal(mod.exports.leaseProcessAlive(1, 50_000), false);
  assert.equal(mod.exports.leaseProcessAlive(42, 50_000), true);
});

test("findDuplicateMedia는 휴지통(deletedAt != null) 영상을 제외하고 조회한다", async () => {
  let capturedWhere = null;
  const mediaDb = modules({
    "@/lib/prisma": {
      prisma: {
        media: {
          findMany: async ({ where }) => {
            capturedWhere = where;
            return [];
          },
        },
      },
    },
    "@/lib/media-transcode": {},
    "@/lib/auto-subtitles": {},
  })("lib/media-db.ts");

  await mediaDb.findDuplicateMedia("https://youtu.be/dQw4w9WgXcQ");
  assert.equal(capturedWhere.deletedAt, null);
});

test("validateMediaFilePath는 비문자열 썸네일과 내부망 http 썸네일 URL을 차단한다", async () => {
  const { validateMediaFilePath } = modules({
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => null } } },
  })("lib/allowed-paths.ts");

  assert.equal(await validateMediaFilePath(null, true), null);
  assert.equal(await validateMediaFilePath("", true), null);
  assert.notEqual(await validateMediaFilePath(123, true), null);
  assert.notEqual(await validateMediaFilePath({}, true), null);
  assert.notEqual(await validateMediaFilePath("http://127.0.0.1:8080/thumb.jpg", true), null);
  assert.notEqual(await validateMediaFilePath("http://[::ffff:127.0.0.1]/thumb.jpg", true), null);
  assert.equal(await validateMediaFilePath("https://i0.hdslb.com/thumb.jpg", true), null);
});

test("createManagedShareLink는 30개 상한 초과 시 탈락한 활성 링크를 유령으로 남기지 않고 해제한다", async () => {
  const settingsMap = new Map();
  const mediaRow = { id: "m1", type: "VIDEO", isHidden: false, deletedAt: null, userId: "u1", person: null, tags: [] };
  const prisma = {
    media: {
      findUnique: async () => mediaRow,
      findFirst: async () => mediaRow,
    },
    settings: {
      findUnique: async ({ where }) => (settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null),
      findMany: async ({ where }) =>
        (where?.key?.in ?? [])
          .filter(k => settingsMap.has(k))
          .map(k => ({ key: k, value: settingsMap.get(k) })),
      upsert: async ({ where, create, update }) => {
        settingsMap.set(where.key, settingsMap.has(where.key) ? update.value : create.value);
        return { key: where.key, value: settingsMap.get(where.key) };
      },
    },
  };
  const shareLinks = modules({ "@/lib/prisma": { prisma } })("lib/share-links.ts");
  const user = { id: "u1", role: "USER", secretMode: false };

  const tokens = [];
  for (let i = 0; i < 32; i++) {
    const res = await shareLinks.createManagedShareLink(user, { mediaId: "m1", expiresIn: "30d", now: new Date(1000 + i * 1000) });
    assert.equal(res.status, "ok");
    tokens.push(res.token);
  }
  const listed = await shareLinks.listManagedShareLinks(user, "m1", new Date(50_000));
  assert.equal(listed.length, 30);

  // 상한(30개)에서 밀려난 가장 오래된 2개 토큰은 명시적으로 해제되어 접근할 수 없어야 한다
  const oldest = await shareLinks.resolveActiveShareLink(tokens[0], new Date(50_000));
  assert.equal(oldest, null);
  const newest = await shareLinks.resolveActiveShareLink(tokens[31], new Date(50_000));
  assert.equal(newest?.media?.id, "m1");
});

test("editTranscript는 빈 filePath(링크 전용 영상)에서 process.cwd()에 파일을 쓰지 않고 거부한다", () => {
  const autoSub = modules({
    "@/lib/downloader": { findFfmpeg: () => null },
    "@/lib/media-probe": { probeMediaInfo: async () => ({ durationSec: null }) },
    "@/lib/discovery-quota": { DiscoveryQuotaError: class extends Error {}, blockDiscoveryQuota: async () => {}, reserveDiscoveryQuota: async () => {} },
  })("lib/auto-subtitles.ts");

  assert.throws(
    () => autoSub.editTranscript({ id: "link-1", filePath: "" }, { glossary: [{ source: "a", target: "b" }] }),
    /로컬 영상 파일이 없어/,
  );
  assert.equal(autoSub.transcriptState({ id: "link-1", filePath: "" }), null);
});

test("findRelocatableSources는 UNC 하위 폴더 경로에서 선행 이중 백슬래시(\\\\)를 보존한다", async () => {
  const relocate = modules({
    "@/lib/prisma": {
      prisma: {
        media: {
          findMany: async () => [
            { id: "m1", filePath: "\\\\192.168.1.10\\media\\2026\\sub\\video.mp4", thumbnailPath: null },
            { id: "m2", filePath: "\\\\192.168.1.10\\media\\root.mp4", thumbnailPath: null },
          ],
        },
      },
    },
  })("lib/media-relocate.ts");

  const sources = await relocate.findRelocatableSources("D:\\NewArchive");
  const froms = sources.map(s => s.from).sort();
  assert.deepEqual(froms, [
    "\\\\192.168.1.10\\media",
    "\\\\192.168.1.10\\media\\2026\\sub",
  ]);
});

test("다운로드 작업 삭제는 휴지통에 들어간 본인·관리자 영상과 연결되어 있어도 허용하고 타인의 휴지통 영상은 404로 차단한다", async () => {
  let deletedId = null;
  const makeRoute = (user, linkedMedia) => modules({
    "@/lib/api-auth": {
      getSessionUser: async () => user,
      canEditMedia: () => true,
      unauthorized: () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
      forbidden: () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
      notFound: (msg = "not found") => new Response(JSON.stringify({ error: msg }), { status: 404 }),
    },
    "@/lib/download-queue": {
      activeRedownloadWhere: () => ({}),
      cancelJob: async () => false,
      findActiveDownloadByUrl: async () => null,
      kickQueue: () => {},
      moveJobToFront: async () => false,
    },
    "@/lib/prisma": {
      prisma: {
        downloadJob: {
          findUnique: async () => ({ id: "job-1", url: "https://youtu.be/abc12345678", mediaId: "m1", userId: "u1", status: "FAILED", options: "{}" }),
          deleteMany: async ({ where }) => { deletedId = where.id; return { count: 1 }; },
        },
        media: {
          findMany: async () => linkedMedia,
        },
      },
    },
  })("app/api/downloads/[id]/route.ts");

  const ownTrashedRoute = makeRoute(
    { id: "u1", role: "USER", secretMode: false },
    [{ isHidden: false, userId: "u1", deletedAt: new Date() }],
  );
  const resOwn = await ownTrashedRoute.DELETE(new Request("http://localhost/api/downloads/job-1", { method: "DELETE" }), { params: Promise.resolve({ id: "job-1" }) });
  assert.equal(resOwn.status, 200);
  assert.equal(deletedId, "job-1");

  const otherTrashedRoute = makeRoute(
    { id: "u2", role: "USER", secretMode: false },
    [{ isHidden: false, userId: "u1", deletedAt: new Date() }],
  );
  const resOther = await otherTrashedRoute.DELETE(new Request("http://localhost/api/downloads/job-1", { method: "DELETE" }), { params: Promise.resolve({ id: "job-1" }) });
  assert.equal(resOther.status, 404);
});

test("POST /api/work-center는 트랜스코드 대기열이 busy일 때 200 대신 429를 반환한다", async () => {
  const route = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "admin", role: "ADMIN", secretMode: true }),
      forbidden: () => new Response(null, { status: 403 }),
      unauthorized: () => new Response(null, { status: 401 }),
    },
    "@/lib/background-work": {
      backgroundWorkStatus: () => [{ id: "transcode:m1", state: "failed", title: "720p 변환" }],
    },
    "@/lib/media-transcode": {
      requestLowQuality: async () => "busy",
      requestAudioOnly: async () => "busy",
    },
    "@/lib/media-preview": { requestPreview: async () => "pending" },
    "@/lib/prisma": {
      prisma: {
        media: {
          findFirst: async () => ({ id: "m1", filePath: "D:\\media\\a.mp4", durationSec: 10, fileSize: 1000, isHidden: false }),
        },
      },
    },
  })("app/api/work-center/route.ts");

  const res = await route.POST(new Request("http://localhost/api/work-center", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "transcode:m1" }),
  }));
  assert.equal(res.status, 429);
});

test("DELETE /api/media/[id]는 TrashError 발생 시 500 대신 원래 상태 코드(503 등)를 반환한다", async () => {
  class MockTrashError extends Error {
    constructor(message, status = 409) { super(message); this.status = status; }
  }
  const route = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "u1", role: "USER", secretMode: false }),
    },
    "@/lib/trash-files": {
      TrashError: MockTrashError,
      moveToTrash: async () => { throw new MockTrashError("NAS 오프라인", 503); },
    },
    "@/lib/prisma": {
      prisma: {
        media: {
          findFirst: async () => ({ id: "m1", userId: "u1", filePath: "D:\\media\\a.mp4", thumbnailPath: null, isHidden: false }),
        },
      },
    },
  })("app/api/media/[id]/route.ts");

  const res = await route.DELETE(new Request("http://localhost/api/media/m1", { method: "DELETE" }), { params: Promise.resolve({ id: "m1" }) });
  assert.equal(res.status, 503);
});

test("findRelocatableSources는 하위 폴더째 옮긴 NAS를 위해 공유 폴더도 후보로 준다", async () => {
  const relocate = modules({
    "@/lib/prisma": { prisma: { media: { findMany: async () => ["2020\\a.mp4", "2021\\b.mp4"].map((name, i) => ({ id: `m${i}`, filePath: `\\\\old\\media\\${name}`, thumbnailPath: null })) } } },
  })("lib/media-relocate.ts");
  const sources = await relocate.findRelocatableSources("\\\\new\\media");
  assert.deepEqual(sources[0], { from: "\\\\old\\media", count: 2 });
  assert.equal(relocate.relocatePath("\\\\old\\media\\2020\\a.mp4", sources[0].from, "\\\\new\\media"), "\\\\new\\media\\2020\\a.mp4");
  assert.equal(sources.length, 3);
});

test("refreshInfoFiles는 여러 영상을 한꺼번에 고쳐도 정보 파일을 하나씩 쓴다", async () => {
  let active = 0, most = 0, written = 0;
  const promises = {
    ...fs.promises,
    writeFile: async () => { most = Math.max(most, ++active); await new Promise(resolve => setTimeout(resolve, 2)); active--; },
    rename: async () => { written++; },
    rm: async () => {},
  };
  const { refreshInfoFiles } = modules({
    "node:fs": { ...fs, default: { ...fs, promises }, promises },
    "@/lib/prisma": { prisma: { media: { findUnique: async ({ where }) => ({ id: where.id, title: where.id, filePath: `D:\\none\\${where.id}.mp4`, sourceUrl: null, recordedAt: null, memo: null, isHidden: false, deletedAt: null, person: null, tags: [] }) } } },
    "@/lib/background-work": {},
    "@/lib/media-storage": { sharesStorage: async () => true, probeFileSystem: work => work },
  })("lib/media-info-file.ts");
  refreshInfoFiles(Array.from({ length: 20 }, (_, i) => `m${i}`));
  refreshInfoFiles(["m0"]);
  for (let i = 0; i < 200 && written < 21; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(written, 21);
  assert.equal(most, 1);
});
