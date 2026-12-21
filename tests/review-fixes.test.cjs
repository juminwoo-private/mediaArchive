const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

test("대기열 슬라이스와 하이브리드 아이템 판별(#2, #4)이 경계 플래그와 외부 재생 방식을 정확히 계산한다", async () => {
  const { sliceQueueWindow, toQueueWindowItem } = modules({
    "@/lib/prisma": { prisma: {} },
    "@/lib/library-search": { refreshLibrarySearch: async () => {} },
  })("lib/play-queue.ts");

  const items85 = Array.from({ length: 85 }, (_, i) => ({ id: `v-${i}`, title: `영상 ${i}` }));
  const atStart = sliceQueueWindow(items85, 0);
  assert.equal(atStart.items.length, 81);
  assert.equal(atStart.hasPrevBeyond, false);
  assert.equal(atStart.hasNextBeyond, true);

  const atMid = sliceQueueWindow(items85, 42);
  assert.equal(atMid.items.length, 81);
  assert.equal(atMid.hasPrevBeyond, true);
  assert.equal(atMid.hasNextBeyond, true);

  const atEnd = sliceQueueWindow(items85, 84);
  assert.equal(atEnd.items.length, 81);
  assert.equal(atEnd.hasPrevBeyond, true);
  assert.equal(atEnd.hasNextBeyond, false);

  const local = toQueueWindowItem({ id: "l1", title: "로컬", thumbnailPath: null, filePath: "/media/a.mp4", sourceUrl: null });
  assert.equal(local.externalKind, undefined);
  assert.equal("filePath" in local, false);

  const yt = toQueueWindowItem({ id: "y1", title: "유튜브", thumbnailPath: null, filePath: "", sourceUrl: "https://youtu.be/dQw4w9WgXcQ" });
  assert.equal(yt.externalKind, "youtube");
  assert.equal(yt.directUrl, undefined);
  assert.equal(yt.youtubeUrl, "https://youtu.be/dQw4w9WgXcQ"); // 작은 창에서 다음 유튜브 영상으로 바꿔 틀 때 씀

  const direct = toQueueWindowItem({ id: "d1", title: "직링크", thumbnailPath: null, filePath: "", sourceUrl: "https://cdn.example.com/stage.mp4" });
  assert.equal(direct.externalKind, "direct-video");
  assert.equal(direct.directUrl, "https://cdn.example.com/stage.mp4");
  assert.equal(direct.youtubeUrl, undefined);

  const ext = toQueueWindowItem({ id: "e1", title: "외부페이지", thumbnailPath: null, filePath: "", sourceUrl: "https://vimeo.com/12345" });
  assert.equal(ext.externalKind, "external-page");
});

test("GET /api/play-queue(#4)는 81개 경계를 넘어 다음·처음·끝 구간을 이어서 내려준다", async () => {
  const dbRows = Array.from({ length: 90 }, (_, i) => ({
    id: `m-${String(i).padStart(2, "0")}`,
    title: `무대 ${i}`,
    thumbnailPath: null,
    filePath: i % 5 === 0 ? "" : `/media/${i}.mp4`,
    sourceUrl: i % 5 === 0 ? "https://youtu.be/dQw4w9WgXcQ" : null,
  }));

  const route = modules({
    "@/lib/prisma": {
      prisma: {
        media: { findMany: async () => dbRows },
        playlist: { findUnique: async () => null },
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/library-search": { refreshLibrarySearch: async () => {} },
  })("app/api/play-queue/route.ts");

  const nextRes = await route.GET(new Request("http://local/api/play-queue?listQuery=&id=m-80"));
  assert.equal(nextRes.status, 200);
  const nextQueue = await nextRes.json();
  assert.equal(nextQueue.total, 90);
  assert.equal(nextQueue.hasPrevBeyond, true);
  assert.equal(nextQueue.hasNextBeyond, false);
  assert.equal(nextQueue.items.at(-1).id, "m-89");
  assert.equal(nextQueue.items.find(i => i.id === "m-85").externalKind, "youtube");

  const startRes = await route.GET(new Request("http://local/api/play-queue?listQuery=&edge=start"));
  const startQueue = await startRes.json();
  assert.equal(startQueue.items[0].id, "m-00");
  assert.equal(startQueue.hasPrevBeyond, false);
  assert.equal(startQueue.hasNextBeyond, true);
});

test("백그라운드 자동 챕터 저장(#3)은 수동 편집·전체 삭제 뒤 도착해도 덮어쓰지 않는다", async t => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-review-ch-"));
  const db = new PrismaClient({
    datasources: { db: { url: `file:${path.join(tempDir, "test.db").replace(/\\/g, "/")}` } },
  });
  t.after(async () => {
    await db.$disconnect();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const sql = execFileSync(
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"],
    { encoding: "utf8", cwd: root },
  );
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) {
    await db.$executeRawUnsafe(statement);
  }
  await db.media.create({ data: { id: "v-untouched", title: "미편집", type: "VIDEO", filePath: "" } });
  await db.media.create({ data: { id: "v-cleared", title: "수동삭제", type: "VIDEO", filePath: "" } });

  const markers = modules({ "@/lib/prisma": { prisma: db } })("lib/media-markers.ts");
  markers.clearChapterManualEditMarkForTest();

  // 미편집 영상은 자동 챕터 저장 허용, 이미 챕터가 있으면 재덮어쓰기 차단
  const firstOk = await markers.saveChaptersIfUntouched("v-untouched", [{ label: "자동 곡1", startSec: 0, endSec: 60 }]);
  assert.equal(firstOk, true);
  const secondOk = await markers.saveChaptersIfUntouched("v-untouched", [{ label: "늦게온 자동", startSec: 0, endSec: 90 }]);
  assert.equal(secondOk, false);
  assert.deepEqual((await markers.getMarkers("v-untouched")).chapters.map(c => c.label), ["자동 곡1"]);

  // 수동으로 전체 삭제(빈 배열 저장)한 뒤 백그라운드 자동 챕터가 도착해도 다시 생기지 않아야 한다
  markers.markChaptersManuallyEdited("v-cleared");
  await markers.saveChapters("v-cleared", []);
  const afterClearOk = await markers.saveChaptersIfUntouched("v-cleared", [{ label: "부활한 자동", startSec: 0, endSec: 60 }]);
  assert.equal(afterClearOk, false);
  assert.equal((await markers.getMarkers("v-cleared")).chapters.length, 0);
});

test("앨범 0초 챕터 링크(#5)는 ?t=0을 포함해 이전 시청 위치로 건너뛰지 않도록 한다", () => {
  const jsxSource = fs.readFileSync(path.join(root, "components/ArtistAlbums.tsx"), "utf8");
  assert.match(jsxSource, /startSec >= 0/);
  assert.doesNotMatch(jsxSource, /typeof startSec === "number" && startSec > 0/);
});

test("YouTube IFrame API 로더(#6)는 실패·타임아웃 시 스크립트를 정리하고 다음 호출에서 재시도한다", async t => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  });

  const scripts = [];
  const head = {
    appendChild(el) {
      scripts.push(el);
    },
  };
  const win = {
    YT: undefined,
    onYouTubeIframeAPIReady: undefined,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
  };
  globalThis.window = win;
  globalThis.document = {
    head,
    querySelector: () => scripts.find(s => !s.removed) ?? null,
    createElement: () => {
      const el = {
        src: "",
        async: false,
        removed: false,
        onerror: null,
        remove() {
          this.removed = true;
        },
      };
      return el;
    },
  };

  const ytLoader = modules({})("lib/youtube-iframe-api.ts");
  ytLoader._resetYouTubeIframeApiLoaderForTest();

  // 1차 시도 실패 시 Promise reject 및 실패 script 제거
  const firstPromise = ytLoader.loadYouTubeIframeApi(500);
  assert.equal(scripts.length, 1);
  scripts[0].onerror();
  await assert.rejects(firstPromise, /Failed to load/);
  assert.equal(scripts[0].removed, true);

  // 2차 재시도(동시 호출 2개 공유) 성공
  const p2 = ytLoader.loadYouTubeIframeApi(500);
  const p3 = ytLoader.loadYouTubeIframeApi(500);
  assert.equal(p2, p3);
  assert.equal(scripts.length, 2);
  const fakeYt = { Player: function MockPlayer() {} };
  win.YT = fakeYt;
  win.onYouTubeIframeAPIReady();
  assert.equal(await p2, fakeYt);
  assert.equal(await p3, fakeYt);

  // 타임아웃 시 스크립트 제거 후 재시도 가능 확인
  win.YT = undefined;
  ytLoader._resetYouTubeIframeApiLoaderForTest();
  const timeoutPromise = ytLoader.loadYouTubeIframeApi(25);
  assert.equal(scripts.length, 3);
  await assert.rejects(timeoutPromise, /timed out/);
  assert.equal(scripts[2].removed, true);
});

test("소장 다운로드 취소는 매니저와 같은 작업 ID를 취소한다", async () => {
  let active = { id: "job1" };
  const route = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ id: "video" }) },
      downloadJob: { findFirst: async () => active } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "owner" }), canEditMedia: () => true },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/download-queue": { activeRedownloadWhere: id => ({ mediaId: id }), cancelJob: async id => {
      assert.equal(id, active.id);
      active = null;
      return true;
    } },
  })("app/api/media/[id]/redownload/route.ts");
  const cancel = () => route.DELETE(new Request("http://local"), { params: Promise.resolve({ id: "video" }) });
  assert.deepEqual(await (await cancel()).json(), { canceled: true });
  assert.deepEqual(await (await cancel()).json(), { canceled: false });
});

test("loadPlayQueueWindow는 링크 전용 영상에 대해서도 이전·다음 영상을 정상 반환한다", async () => {
  const rows = [
    { id: "m-1", title: "첫 영상(로컬)", thumbnailPath: null, filePath: "/media/1.mp4", sourceUrl: null },
    { id: "m-2", title: "가운데 영상(링크)", thumbnailPath: null, filePath: "", sourceUrl: "https://youtu.be/dQw4w9WgXcQ" },
    { id: "m-3", title: "다음 영상(링크)", thumbnailPath: null, filePath: "", sourceUrl: "https://youtu.be/oHg5SJYRHA0" },
  ];
  const { loadPlayQueueWindow } = modules({
    "@/lib/prisma": {
      prisma: {
        media: { findMany: async () => rows },
        playlist: { findUnique: async () => null },
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/library-search": { refreshLibrarySearch: async () => {} },
  })("lib/play-queue.ts");

  const loaded = await loadPlayQueueWindow({ currentId: "m-2", query: {}, user: null });
  assert.equal(loaded.prevMedia?.id, "m-1");
  assert.equal(loaded.nextMedia?.id, "m-3");
});

test("POST /api/media/[id]/convert-to-link는 로컬 파일과 파생 파일을 삭제하고 링크 모드로 전환한다", async t => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-convert-link-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const videoPath = path.join(tempDir, "stage.mp4");
  const previewPath = path.join(tempDir, "stage.preview.jpg");
  const lowPath = path.join(tempDir, "stage.720p.mp4");
  const low480Path = path.join(tempDir, "stage.480p.mp4");
  const thumbPath = path.join(tempDir, "stage.jpg");
  fs.writeFileSync(videoPath, Buffer.alloc(1024, 1));
  fs.writeFileSync(previewPath, Buffer.alloc(256, 2));
  fs.writeFileSync(lowPath, Buffer.alloc(512, 3));
  fs.writeFileSync(low480Path, Buffer.alloc(256, 3));
  fs.writeFileSync(thumbPath, Buffer.alloc(128, 4));

  const imported = path.join(tempDir, "stage.und-import1.vtt");
  const manual = path.join(tempDir, "stage.en.vtt");
  const otherAuto = path.join(tempDir, "stage.live.ko-auto.vtt");
  const auto = path.join(tempDir, "stage.ko-auto.vtt");
  for (const file of [imported, manual, otherAuto, auto]) fs.writeFileSync(file, "WEBVTT");
  let failUpdate = false;

  let mediaRow = {
    id: "loc-1",
    title: "로컬 무대",
    filePath: videoPath,
    thumbnailPath: thumbPath,
    sourceUrl: "https://youtu.be/dQw4w9WgXcQ",
    userId: "u-1",
    isHidden: false,
    fileSize: 1024,
    width: 1920,
    height: 1080,
  };
  let otherRows = [];
  let updateArgs = null;

  const route = modules({
    "@/lib/prisma": {
      prisma: {
        $transaction(work) { return work(this); },
        downloadJob: { findFirst: async () => null },
        settings: { findUnique: async () => null },
        media: {
          findFirst: async () => mediaRow,
          findMany: async () => otherRows,
          update: async args => {
            if (failUpdate) throw Error("DB update failed");
            updateArgs = args;
            return { ...mediaRow, ...args.data };
          },
        },
      },
    },
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "u-1", role: "ADMIN", secretMode: false }),
      canEditMedia: () => true,
      unauthorized: () => new Response("Unauthorized", { status: 401 }),
      forbidden: (msg = "Forbidden") => new Response(JSON.stringify({ error: msg }), { status: 403 }),
      notFound: () => new Response("Not Found", { status: 404 }),
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/allowed-paths": {
      allowedMediaRoots: async () => [tempDir],
      canonicalMediaPath: file => fs.realpathSync(path.resolve(file)),
      isAllowedMediaPath: async file => path.resolve(file).startsWith(tempDir),
    },
    "@/lib/imported-subtitles": { archiveImportedSubtitles: async () => {} },
    "@/lib/url-safety": {
      validateExternalMediaUrl: url => ({ ok: true, url }),
    },
    "@/lib/source-availability": { checkSourceAvailable: async () => sourceCheck },
  })("app/api/media/[id]/convert-to-link/route.ts");

  const params = Promise.resolve({ id: "loc-1" });

  // 0) 원본이 삭제·비공개면 파일을 지우지 않고 409
  let sourceCheck = { ok: false, error: "원본 YouTube 영상이 삭제되었거나 찾을 수 없습니다. 파일을 지우지 않았습니다." };
  const goneRes = await route.POST(new Request("http://local", {
    method: "POST", body: JSON.stringify({ confirm: "CONVERT_TO_LINK" }),
  }), { params });
  assert.equal(goneRes.status, 409);
  assert.match((await goneRes.json()).error, /삭제되었거나/);
  assert.equal(updateArgs, null);
  for (const file of [videoPath, thumbPath, previewPath, lowPath, auto]) assert.ok(fs.existsSync(file));
  sourceCheck = { ok: true };

  // 1) 확인 문구 누락 시 400
  const noConfirm = await route.POST(
    new Request("http://local/api/media/loc-1/convert-to-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    { params },
  );
  assert.equal(noConfirm.status, 400);
  assert.equal(fs.existsSync(videoPath), true);

  // 2) 다른 미디어가 같은 파일을 참조 중이면 409 및 삭제 중단
  otherRows = [{ id: "other", filePath: videoPath, thumbnailPath: null }];
  const sharedRes = await route.POST(
    new Request("http://local/api/media/loc-1/convert-to-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "CONVERT_TO_LINK" }),
    }),
    { params },
  );
  assert.equal(sharedRes.status, 409);
  assert.equal(fs.existsSync(videoPath), true);

  // 3) 정상 전환 시 파일·파생 파일 삭제 + 링크 모드 DB 업데이트
  otherRows = [];
  failUpdate = true;
  const failed = await route.POST(new Request("http://local", {
    method: "POST", body: JSON.stringify({ confirm: "CONVERT_TO_LINK" }),
  }), { params });
  assert.equal(failed.status, 500);
  for (const file of [videoPath, auto, imported, thumbPath, previewPath, lowPath]) assert.ok(fs.existsSync(file));
  failUpdate = false;
  const okRes = await route.POST(
    new Request("http://local/api/media/loc-1/convert-to-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "CONVERT_TO_LINK" }),
    }),
    { params },
  );
  assert.equal(okRes.status, 200);
  const body = await okRes.json();
  assert.equal(body.success, true);
  assert.equal(body.freedBytes, 1024 + 256 + 512 + 256 + 128 + 6); // 영상·미리보기·720p·480p·썸네일·자동 자막
  assert.equal(body.remainingFiles, 0);
  assert.equal(fs.existsSync(auto), false);
  for (const file of [imported, manual, otherAuto]) assert.equal(fs.readFileSync(file, "utf8"), "WEBVTT");
  assert.equal(fs.existsSync(videoPath), false);
  assert.equal(fs.existsSync(previewPath), false);
  assert.equal(fs.existsSync(lowPath), false);
  assert.equal(fs.existsSync(low480Path), false, "480p 사본도 함께 지운다");
  assert.equal(fs.existsSync(thumbPath), false);
  assert.deepEqual(updateArgs.data, {
    filePath: "",
    fileSize: null,
    width: null,
    height: null,
    thumbnailPath: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  });
});

test("일괄 전환은 보관함과 폴더를 한 번씩 읽고 저장 실패와 파일 잠금을 구별한다", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "media-batch-link-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rows = ["left", "right"].map(id => ({
    id, filePath: path.join(dir, id + ".mp4"), thumbnailPath: null, sourceUrl: "https://example.com/" + id + ".mp4",
  }));
  for (const row of rows) fs.writeFileSync(row.filePath, row.id);
  let scans = 0, queries = 0;
  let commitFails = true;
  const tx = { downloadJob: { findFirst: async () => null }, media: {
    findMany: async () => { queries++; return rows; },
    update: async ({ where, data }) => ({ ...rows.find(row => row.id === where.id), ...data }),
  } };
  const { convertMediaToLinks } = modules({
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => null }, $transaction: async work => {
      const prepared = await work(tx);
      if (commitFails) throw Error("commit failed");
      return prepared;
    } } },
    "@/lib/allowed-paths": {
      allowedMediaRoots: async () => [dir], isAllowedMediaPath: async file => path.dirname(file) === dir,
      canonicalMediaPath: file => path.resolve(file),
    },
    "@/lib/source-availability": { checkSourceAvailable: async () => ({ ok: true }) },
    "@/lib/imported-subtitles": { archiveImportedSubtitles: async () => {} },
    "node:fs": {
      ...fs,
      promises: { ...fs.promises, readdir: async folder => { scans++; return fs.promises.readdir(folder); } },
      unlinkSync(file) {
        if (file === rows[1].filePath) throw Object.assign(Error("busy"), { code: "EBUSY" });
        fs.unlinkSync(file);
      },
    },
  })("lib/convert-to-link.ts");
  await assert.rejects(convertMediaToLinks(rows), /commit failed/);
  for (const row of rows) assert.equal(fs.readFileSync(row.filePath, "utf8"), row.id);
  commitFails = false;
  scans = queries = 0;
  const results = await convertMediaToLinks(rows);
  assert.equal(scans, 1);
  assert.equal(queries, 1);
  assert.deepEqual(results.map(r => [r.ok, r.media.filePath, r.remainingFiles, r.freedBytes]), [
    [true, "", 0, 4], [true, "", 1, 0],
  ]);
  assert.equal(fs.existsSync(rows[0].filePath), false);
  assert.equal(fs.readFileSync(rows[1].filePath, "utf8"), "right");
});

test("링크 전환 전 원본 확인: 삭제·비공개·연결 실패면 막고, 내부 주소로 넘어가는 것은 따라가지 않는다", async () => {
  const { checkSourceAvailable } = modules()("lib/source-availability.ts");
  const yt = { kind: "youtube", videoId: "dQw4w9WgXcQ", embedUrl: "", sourceUrl: "https://youtu.be/dQw4w9WgXcQ" };
  const reply = (status, headers = {}) => async () => new Response(null, { status, headers });
  assert.deepEqual(await checkSourceAvailable(yt, async () => Response.json({ type: "video", html: `<iframe src="https://www.youtube.com/embed/${yt.videoId}"></iframe>` })), { ok: true });
  assert.match((await checkSourceAvailable(yt, reply(401))).error, /비공개/);
  assert.match((await checkSourceAvailable(yt, reply(404))).error, /삭제/);
  assert.equal((await checkSourceAvailable(yt, async () => { throw new Error("offline"); })).ok, false);

  const direct = { kind: "direct-video", url: "https://cdn.example.com/a.mp4", sourceUrl: "https://cdn.example.com/a.mp4" };
  const mediaHeader = Buffer.from("00000018667479706d703432", "hex");
  const checks = [];
  const partialVideo = async (_url, init) => {
    checks.push(new Headers(init.headers).get("range"));
    return new Response(mediaHeader, { status: 206, headers: { "content-type": "video/mp4" } });
  };
  assert.deepEqual(await checkSourceAvailable(direct, partialVideo), { ok: true });
  assert.deepEqual(checks, ["bytes=0-4095"]);
  assert.equal((await checkSourceAvailable(direct, async () => new Response("<html>login</html>"))).ok, false);
  assert.equal((await checkSourceAvailable(direct, async () => new Response("<html>login</html>", { headers: { "content-type": "video/mp4" } }))).ok, false);
  assert.equal((await checkSourceAvailable({ ...direct, kind: "external-page", hostname: "example.com" }, partialVideo)).ok, false);
  assert.match((await checkSourceAvailable(direct, reply(404))).error, /사라졌/);
  const toPrivate = async url => url.includes("cdn.example.com")
    ? new Response(null, { status: 302, headers: { location: "http://192.168.0.5/a.mp4" } })
    : new Response(null, { status: 200 });
  assert.equal((await checkSourceAvailable(direct, toPrivate)).ok, false);
});

test("480p 사본: 720p와 같은 폴더에 높이만 다른 이름으로 두고, 영상 지울 때 함께 지우며, 폴더에서 영상을 찾을 때는 뺀다", () => {
  const files = modules({})("lib/media-files.ts");
  const video = path.join(os.tmpdir(), "clip.mkv");
  assert.equal(files.lowQualityPath(video), path.join(os.tmpdir(), "clip.720p.mp4"));
  assert.equal(files.lowQualityPath(video, 480), path.join(os.tmpdir(), "clip.480p.mp4"));
  const deleted = files.mediaDeletionPaths({ filePath: video, thumbnailPath: null }, new Map([[os.tmpdir(), []]]));
  assert.ok(deleted.includes(path.join(os.tmpdir(), "clip.720p.mp4")));
  assert.ok(deleted.includes(path.join(os.tmpdir(), "clip.480p.mp4")));
  assert.ok(deleted.includes(path.join(os.tmpdir(), "clip.audio.m4a")));
  assert.equal(files.MEDIA_COPY_FILE.test("clip.480p.mp4"), true);
  assert.equal(files.MEDIA_COPY_FILE.test("clip.audio.m4a"), true, "음성만 듣기 소리 파일도 영상으로 잡지 않는다");
  assert.equal(files.MEDIA_COPY_FILE.test("song.m4a"), false);
  assert.equal(files.MEDIA_COPY_FILE.test("clip.720p.mp4"), true);
  assert.equal(files.MEDIA_COPY_FILE.test("clip-480p.mp4"), false);
  assert.equal(files.MEDIA_COPY_FILE.test("clip.720p.part-media-pc.mp4"), true, "다른 서버가 만드는 중인 사본도 영상으로 잡지 않는다");
  assert.equal(files.MEDIA_COPY_FILE.test("clip.audio.part-media-pc.m4a"), true);
  const part = files.partPath(path.join("nas", "clip.720p.mp4"));
  assert.match(path.basename(part), /^clip\.720p\.part-[\w-]+\.mp4$/, "임시 파일에 PC 이름이 붙고 확장자는 그대로");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-part-"));
  try {
    const out = path.join(dir, "clip.720p.mp4");
    fs.writeFileSync(out, "other-server");
    fs.writeFileSync(files.partPath(out), "mine");
    files.publishPart(files.partPath(out), out);
    assert.equal(fs.readFileSync(out, "utf8"), "other-server", "다른 서버가 먼저 만든 사본은 덮어쓰지 않는다");
    assert.equal(fs.existsSync(files.partPath(out)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("480p 사본: 720p를 만들 필요 없는 720p H.264 원본도 480p는 만들고, 원본이 480p 이하면 만들지 않는다", async t => {
  const ffmpegPath = require("ffmpeg-static");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcode-480-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = (name, size) => {
    const file = path.join(dir, name);
    execFileSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc=duration=2:size=${size}:rate=24`, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-y", file]);
    return file;
  };
  const hd = make("hd.mp4", "1280x720");
  const small = make("small.mp4", "640x360");
  const transcode = modules({
    "@/lib/downloader": { findFfmpeg: () => ffmpegPath },
    "@/lib/media-storage": { probeFileSystem: work => work },
    "@/lib/background-work": { scheduleWork: (_id, _label, work) => work() },
  })("lib/media-transcode.ts");

  assert.equal(await transcode.requestLowQuality({ id: "hd", filePath: hd }, false, 480), "pending");
  let status = "pending";
  for (let i = 0; i < 200 && status === "pending"; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    status = await transcode.requestLowQuality({ id: "hd", filePath: hd }, false, 480);
  }
  assert.equal(status, "ready");
  const probe = (() => { try { execFileSync(ffmpegPath, ["-hide_banner", "-i", path.join(dir, "hd.480p.mp4")], { stdio: "pipe" }); } catch (error) { return String(error.stderr); } })();
  assert.match(probe, /Video: h264[^\n]*\b854x480\b/);

  assert.equal(await transcode.requestLowQuality({ id: "small", filePath: small }, false, 480), "pending");
  for (let i = 0; i < 100 && status !== "unavailable"; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    status = await transcode.requestLowQuality({ id: "small", filePath: small }, false, 480);
  }
  assert.equal(status, "unavailable", "360p 원본은 480p로 줄일 게 없다");
  assert.equal(fs.existsSync(path.join(dir, "small.480p.mp4")), false);
});

test("음성만 듣기 소리 파일: 영상의 소리만 m4a로 만들고, 소리 없는 영상은 만들지 않는다, 화질 변환 대기열을 기다리지 않는다", async t => {
  const ffmpegPath = require("ffmpeg-static");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audio-only-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = (name, withAudio, size = "640x360") => {
    const file = path.join(dir, name);
    execFileSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc=duration=2:size=${size}:rate=24`,
      ...(withAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "libopus"] : []),
      "-pix_fmt", "yuv420p", "-c:v", "libvpx-vp9", "-b:v", "200k", "-y", file]);
    return file;
  };
  const withSound = make("with-sound.webm", true);
  const silent = make("silent.webm", false);
  const big = make("big.webm", false, "1280x720");
  // 화질 변환 대기열은 시험 끝까지 막아 둔다: 소리 파일이 그 뒤에 밀리지 않아야 한다
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const videoJobs = [];
  const transcode = modules({
    "@/lib/downloader": { findFfmpeg: () => ffmpegPath },
    "@/lib/media-storage": { probeFileSystem: work => work },
    "@/lib/background-work": {
      scheduleWork: id => { videoJobs.push(id); return gate; },
      observeWork: (_id, _label, work) => work(),
    },
  })("lib/media-transcode.ts");
  t.after(() => release());
  const settle = async (media, want) => {
    let status = await transcode.requestAudioOnly(media);
    for (let i = 0; i < 200 && status !== want; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      status = await transcode.requestAudioOnly(media);
    }
    return status;
  };

  assert.equal(await transcode.requestLowQuality({ id: "big", filePath: big }), "pending");
  for (let i = 0; i < 100 && !videoJobs.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(videoJobs, ["transcode:big"], "720p 변환이 돌고 있다");

  assert.equal(await settle({ id: "with-sound", filePath: withSound }, "ready"), "ready");
  const probe = (() => { try { execFileSync(ffmpegPath, ["-hide_banner", "-i", path.join(dir, "with-sound.audio.m4a")], { stdio: "pipe" }); } catch (error) { return String(error.stderr); } })();
  assert.match(probe, /Audio: aac/, "opus 소리는 AAC로 바꿔 아이폰에서도 열리게 한다");
  assert.doesNotMatch(probe, /Video:/, "영상은 넣지 않는다");

  assert.equal(await settle({ id: "silent", filePath: silent }, "unavailable"), "unavailable");
  assert.equal(fs.existsSync(path.join(dir, "silent.audio.m4a")), false);
});
