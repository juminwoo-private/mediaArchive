const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { modules } = require("./helpers.cjs");

test("1. inspectAllowedMediaPath: 다른 NAS 루트가 느리거나 실패해도 로컬 파일·썸네일 검사는 즉시 완료된다", async t => {
  const localRoot = path.resolve(os.tmpdir(), "perf-local-media");
  const extraRoot = path.resolve(os.tmpdir(), "perf-extra-media");
  const outsideRoot = path.resolve(os.tmpdir(), "perf-outside");
  const localThumb = path.join(localRoot, "thumb.jpg");
  const missingLocal = path.join(localRoot, "missing.jpg");
  const escapingLink = path.join(localRoot, "escape.jpg");
  const crossRootLink = path.join(localRoot, "cross.jpg");
  const slowUncRoot = "\\\\192.168.133.102\\mediaArchive";
  const realpathCalls = [];
  let configuredUnc = slowUncRoot;

  t.after(() => {
    delete process.env.MEDIA_ARCHIVE_ALLOWED_MEDIA_ROOTS;
  });
  process.env.MEDIA_ARCHIVE_ALLOWED_MEDIA_ROOTS = extraRoot;

  const { inspectAllowedMediaPath, invalidateAllowedMediaRootsCache } = modules({
    "@/lib/prisma": {
      prisma: {
        settings: {
          findUnique: async () => ({ value: configuredUnc }),
        },
      },
    },
    "@/lib/media-files": {
      PUBLIC_MEDIA_DIR: localRoot,
      resolveMediaPath: p => p,
      SUBTITLE_FILE: /\.vtt$/i,
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-storage": {
      probeFileSystem: (work, timeoutMs = 3000) => Promise.race([
        work,
        new Promise(resolve => setTimeout(() => resolve(null), timeoutMs)),
      ]),
    },
    "node:fs": {
      ...fs,
      promises: {
        ...fsp,
        async realpath(target) {
          const normalized = path.resolve(target);
          realpathCalls.push(normalized);
          if (normalized.toLowerCase() === path.resolve(slowUncRoot).toLowerCase()) {
            await new Promise(resolve => setTimeout(resolve, 250));
            const err = new Error("ENOENT");
            err.code = "ENOENT";
            throw err;
          }
          if (normalized.toLowerCase() === missingLocal.toLowerCase()) {
            const err = new Error("ENOENT");
            err.code = "ENOENT";
            throw err;
          }
          if (normalized.toLowerCase() === escapingLink.toLowerCase()) {
            return path.join(outsideRoot, "secret.mp4");
          }
          if (normalized.toLowerCase() === crossRootLink.toLowerCase()) {
            return path.join(extraRoot, "shared.jpg");
          }
          return normalized;
        },
      },
    },
  })("lib/allowed-paths.ts");

  invalidateAllowedMediaRootsCache();

  const startedAt = performance.now();
  const inspect = await inspectAllowedMediaPath();
  const thumbResult = await inspect(localThumb);
  const elapsedMs = performance.now() - startedAt;

  assert.deepEqual(thumbResult, { kind: "available", path: localThumb });
  assert.ok(elapsedMs < 100, `로컬 검사가 느린 NAS 루트를 기다렸습니다 (${elapsedMs.toFixed(1)}ms)`);
  assert.equal(
    realpathCalls.some(p => p.toLowerCase() === path.resolve(slowUncRoot).toLowerCase()),
    false,
    "무관한 UNC 루트의 realpath가 호출되지 않아야 합니다",
  );

  // 로컬 누락은 missing, 외부 탈출 심볼릭 링크는 unavailable, 다른 허용 루트로 연결된 링크는 available
  assert.deepEqual(await inspect(missingLocal), { kind: "missing" });
  assert.deepEqual(await inspect(escapingLink), { kind: "unavailable" });
  assert.deepEqual(await inspect(crossRootLink), { kind: "available", path: path.join(extraRoot, "shared.jpg") });

  // 설정 변경 후 캐시 무효화 동작 확인
  configuredUnc = path.resolve(os.tmpdir(), "perf-new-root");
  invalidateAllowedMediaRootsCache();
  const inspectAfter = await inspectAllowedMediaPath();
  assert.deepEqual(await inspectAfter(path.join(configuredUnc, "ok.mp4")), {
    kind: "available",
    path: path.join(configuredUnc, "ok.mp4"),
  });
});

test("2. 스트리밍 API는 동기 stat/exists 없이 좁은 DB 조회로 응답하고, 720p 사본 검사는 결과를 캐시한다", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perf-stream-"));
  const thumbFile = path.join(dir, "thumb.jpg");
  const lowFile = path.join(dir, "video.720p.mp4");
  fs.writeFileSync(thumbFile, Buffer.from("jpeg-bytes"));
  fs.writeFileSync(lowFile, Buffer.from("mp4-bytes"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const findFirstCalls = [];
  const slowUncRoot = "\\\\192.168.133.102\\mediaArchive";
  const { inspectAllowedMediaPath, invalidateAllowedMediaRootsCache } = modules({
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => ({ value: slowUncRoot }) } } },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: dir, resolveMediaPath: p => p, SUBTITLE_FILE: /\.vtt$/i },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-storage": { probeFileSystem: work => work },
    "node:fs": {
      ...fs,
      promises: {
        ...fsp,
        async realpath(target) {
          if (path.resolve(target).toLowerCase() === path.resolve(slowUncRoot).toLowerCase()) {
            throw new Error("slow UNC must not be touched for local thumb");
          }
          return path.resolve(target);
        },
      },
    },
  })("lib/allowed-paths.ts");
  invalidateAllowedMediaRootsCache();

  const { GET } = modules({
    fs: {
      ...fs,
      existsSync: () => { throw new Error("existsSync must not be called in stream route"); },
      statSync: () => { throw new Error("statSync must not be called in stream route"); },
    },
    "@/lib/prisma": {
      prisma: {
        settings: { findUnique: async () => ({ value: slowUncRoot }) },
        media: {
          findFirst: async args => {
            findFirstCalls.push(args.select);
            return {
              id: "m1",
              title: "로컬 썸네일",
              filePath: "",
              thumbnailPath: thumbFile,
              isHidden: false,
            };
          },
        },
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}), trashMediaWhere: () => ({}) },
    "@/lib/media-files": {
      findSubtitleFilesAsync: async () => [],
      lowQualityPath: p => p,
      previewImagePath: p => p,
      resolveMediaPath: p => p,
    },
    "@/lib/allowed-paths": { inspectAllowedMediaPath },
    "@/lib/media-storage": { isFolderReachable: async () => true, isNetworkPath: () => false, STORAGE_OFFLINE_HINT: "", STORAGE_OFFLINE_MESSAGE: "" },
    "@/lib/media-file-state": { networkShareRoot: () => null },
  })("app/api/stream/route.ts");

  const res = await GET(new Request("http://local/api/stream?id=m1&type=thumb&v=1"));
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from("jpeg-bytes"));
  assert.deepEqual(findFirstCalls[0], { id: true, title: true, filePath: true, thumbnailPath: true, isHidden: true });

  // 720p 사본 존재 여부 캐시 확인
  let accessCalls = 0;
  const { hasLowQualityAsync } = modules({
    fs: {
      ...fs,
      promises: {
        access: async target => {
          accessCalls += 1;
          return fsp.access(target);
        },
      },
    },
    "@/lib/media-files": { AUDIO_EXTENSIONS: new Set([".mp3"]), lowQualityPath: () => lowFile, resolveMediaPath: p => p },
    "@/lib/media-storage": { probeFileSystem: work => work },
    "@/lib/downloader": { findFfmpeg: () => null },
    "@/lib/background-work": { scheduleWork: async () => {} },
  })("lib/media-transcode.ts");

  assert.equal(await hasLowQualityAsync(path.join(dir, "video.mp4")), true);
  assert.equal(await hasLowQualityAsync(path.join(dir, "video.mp4")), true);
  assert.equal(accessCalls, 1);
});

test("3. loadPlayQueueWindow는 1단계에서 ID만 조회하고 2단계에서 창(최대 81개)의 상세 정보만 읽는다", async () => {
  const allRows = Array.from({ length: 200 }, (_, i) => ({
    id: `m-${String(i).padStart(3, "0")}`,
    title: `Track ${i}`,
    thumbnailPath: null,
    filePath: "",
    sourceUrl: null,
  }));
  const findManyCalls = [];
  const { loadPlayQueueWindow } = modules({
    "@/lib/prisma": {
      prisma: {
        media: {
          findMany: async ({ where, select }) => {
            findManyCalls.push({ where, select });
            if (select && Object.keys(select).length === 1 && select.id === true) {
              return where?.filtered ? allRows.slice(0, 10).map(r => ({ id: r.id })) : allRows.map(r => ({ id: r.id }));
            }
            const idSet = new Set(where?.id?.in ?? []);
            return allRows.filter(r => idSet.has(r.id));
          },
        },
      },
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/library-query": {
      libraryWhere: filter => (filter.q ? { filtered: true } : {}),
      libraryOrderBy: () => [{ createdAt: "desc" }],
    },
    "@/lib/library-search": { refreshLibrarySearch: async () => {} },
  })("lib/play-queue.ts");

  const mid = await loadPlayQueueWindow({ currentId: "m-100", query: { from: "library" }, user: null });
  assert.equal(mid.queue.total, 200);
  assert.equal(mid.queue.items.length, 81);
  assert.equal(mid.queue.hasPrevBeyond, true);
  assert.equal(mid.queue.hasNextBeyond, true);
  assert.equal(mid.prevMedia.id, "m-099");
  assert.equal(mid.nextMedia.id, "m-101");
  assert.equal(mid.queue.items[0].id, "m-060");
  assert.equal(mid.queue.items[80].id, "m-140");

  assert.equal(findManyCalls.length, 2);
  assert.deepEqual(findManyCalls[0].select, { id: true });
  assert.ok(findManyCalls[1].where.id.in.length <= 81);

  // 필터 밖 현재 영상 폴백 + 81개/82개/0개/1개 경계 확인
  const fallback = await loadPlayQueueWindow({ currentId: "m-199", query: { q: "only-first-10" }, user: null });
  assert.equal(fallback.queue.total, 200);
  assert.equal(fallback.prevMedia.id, "m-198");
  assert.equal(fallback.nextMedia, null);
  assert.equal(fallback.queue.hasPrevBeyond, true);
  assert.equal(fallback.queue.hasNextBeyond, false);
});

test("4. generateMediaCover는 진행 중인 원본 stat을 공유하고 순차 요청마다 재검사한다", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perf-cover-"));
  const videoFile = path.join(dir, "sample.mp4");
  fs.writeFileSync(videoFile, "video");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  let statCalls = 0;
  const { generateMediaCover } = modules({
    "@/lib/background-work": { observeWork: async (_id, _label, fn) => fn() },
    "node:fs/promises": {
      ...fsp,
      async stat(target, opts) {
        statCalls += 1;
        return fsp.stat(target, opts);
      },
    },
    "@/lib/media-files": { resolveMediaPath: p => p },
    "@/lib/media-storage": { isNetworkPath: () => false, probeFileSystem: work => work },
    "@/lib/downloader": { findFfmpeg: () => "ffmpeg" },
    "@/lib/quality-cover": { cachedCover: async () => Buffer.from("cover"), extractCover: async () => Buffer.from("cover") },
  })("lib/generate-media-cover.ts");

  const media = { id: "cov-1", filePath: videoFile, durationSec: 10, fileSize: 5, isHidden: false };
  await Promise.all([generateMediaCover(media, false), generateMediaCover(media, false)]);
  assert.equal(statCalls, 1);

  await generateMediaCover(media, false);
  assert.equal(statCalls, 2);

  await generateMediaCover(media, true);
  assert.equal(statCalls, 3);
});

test("5. downloads summary=1은 저장소 프로브를 건너뛰고, useDownloads는 점진적 백오프 후 활성 작업 시 전체 조회로 승격한다", async t => {
  let storageCalls = 0;
  let ongoingRows = [];
  const { GET } = modules({
    "@/lib/prisma": {
      prisma: {
        media: { findMany: async () => [] },
        downloadJob: {
          findMany: async ({ select }) => {
            if (select?.status) return ongoingRows;
            return [];
          },
          $transaction: async () => [],
        },
        $transaction: async ops => Promise.all(ops),
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "u1", role: "ADMIN" }), unauthorized: () => new Response(null, { status: 401 }) },
    "@/lib/download-queue": { isQueuePaused: () => false, kickQueue: () => {}, queueStorageProblem: () => null, setQueuePaused: () => {} },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-storage": {
      downloadDirectory: async () => "dir",
      getDownloadStorageStatus: async () => {
        storageCalls += 1;
        return null;
      },
    },
  })("app/api/downloads/route.ts");

  const summaryRes = await GET(new Request("http://local/api/downloads?summary=1"));
  assert.equal(summaryRes.status, 200);
  assert.deepEqual(await summaryRes.json(), { active: 0, paused: false, storageProblem: null, summary: true });
  assert.equal(storageCalls, 0);

  // useDownloads 점진적 백오프 + 활성 작업 감지 시 full 업그레이드 테스트
  t.mock.timers.enable({ apis: ["setTimeout"] });
  global.window = Object.assign(new EventTarget(), {
    requestAnimationFrame: cb => { cb(); return 1; },
    cancelAnimationFrame: () => {},
  });
  global.document = Object.assign(new EventTarget(), { hidden: false });
  t.after(() => { delete global.window; delete global.document; });

  const requestedUrls = [];
  let summaryActive = 0;
  t.mock.method(global, "fetch", async url => {
    requestedUrls.push(String(url));
    if (String(url).includes("summary=1")) {
      return Response.json({ active: summaryActive, paused: false, storageProblem: null, summary: true });
    }
    return Response.json({ jobs: [{ id: "j1", status: "RUNNING" }], active: 1, paused: false, storageProblem: null, storage: null });
  });

  const { useDownloads } = modules({
    react: {
      useCallback: fn => fn,
      useSyncExternalStore(sub, getSnapshot) {
        const unsub = sub(() => {});
        t.after(unsub);
        return getSnapshot();
      },
    },
  })("lib/use-downloads.ts");

  const flush = async () => {
    for (let i = 0; i < 3; i += 1) {
      await new Promise(resolve => setImmediate(resolve));
    }
  };

  useDownloads(true, false, "summary");
  await flush();
  assert.deepEqual(requestedUrls, ["/api/downloads?summary=1"]);

  // 첫 유휴: 15s 후 2번째 summary 폴링
  t.mock.timers.tick(14_999);
  await flush();
  assert.equal(requestedUrls.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(requestedUrls.length, 2);

  // 2번째 유휴 이후: 30s 백오프 확인 + active=1 반환 시 즉시 full 동기화
  summaryActive = 1;
  t.mock.timers.tick(15_000);
  await flush();
  assert.equal(requestedUrls.length, 2);
  t.mock.timers.tick(15_000);
  await flush();
  assert.equal(requestedUrls.at(-2), "/api/downloads?summary=1");
  assert.equal(requestedUrls.at(-1), "/api/downloads");
});
