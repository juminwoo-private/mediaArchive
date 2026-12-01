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

  const direct = toQueueWindowItem({ id: "d1", title: "직링크", thumbnailPath: null, filePath: "", sourceUrl: "https://cdn.example.com/stage.mp4" });
  assert.equal(direct.externalKind, "direct-video");
  assert.equal(direct.directUrl, "https://cdn.example.com/stage.mp4");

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
