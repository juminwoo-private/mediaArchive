/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
// 구간·챕터 저장(옛 표에 kind 칸 추가 포함), yt-dlp 챕터 읽기, 탐색 미리보기 이미지 만들기
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const { PrismaClient } = require("@prisma/client");
const ffmpegPath = require("ffmpeg-static");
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

let db, tempDir, markers, preview;

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-scene-"));
  db = new PrismaClient({ datasources: { db: { url: `file:${path.join(tempDir, "test.db").replace(/\\/g, "/")}` } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8", cwd: root });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) {
    // 챕터 기능 전 DB처럼: MediaMarker 표를 kind 칸 없이 만든다
    if (statement.includes('CREATE TABLE "MediaMarker"')) {
      await db.$executeRawUnsafe(statement.replace(/\s*"kind" TEXT NOT NULL DEFAULT 'segment',/, ""));
    } else {
      await db.$executeRawUnsafe(statement);
    }
  }
  await db.media.create({ data: { id: "m", title: "m", type: "VIDEO", filePath: "/media/m.mp4" } });
  await db.$executeRawUnsafe(`INSERT INTO "MediaMarker" ("id", "mediaId", "label", "startSec", "endSec") VALUES ('old', 'm', '킬링파트', 30, 45)`);

  const load = modules({ "@/lib/prisma": { prisma: db }, "@/lib/downloader": { findFfmpeg: () => ffmpegPath } });
  markers = load("lib/media-markers.ts");
  preview = load("lib/media-preview.ts");
});

test.after(async () => {
  await db?.$disconnect();
  if (tempDir && tempDir.startsWith(path.join(os.tmpdir(), "media-scene-"))) fs.rmSync(tempDir, { recursive: true, force: true });
});

test("yt-dlp 챕터: 시각이 잘못된 항목은 빼고, 이름이 없으면 '챕터 N', 시작 순으로", () => {
  assert.deepEqual(markers.parseChapters([
    { start_time: 60, end_time: 120, title: " 2절 " },
    { start_time: 0, end_time: 60, title: "" },
    { start_time: 130, end_time: 130, title: "길이 0" },
    { start_time: "x", end_time: 10 },
    null,
  ]), [{ label: "챕터 2", startSec: 0, endSec: 60 }, { label: "2절", startSec: 60, endSec: 120 }]);
  assert.deepEqual(markers.parseChapters(undefined), []);
  assert.equal(markers.parseChapters([{ start_time: 0, end_time: 1, title: "가".repeat(200) }])[0].label.length, markers.CHAPTER_LABEL_MAX);
});

test("옛 표에 kind 칸을 붙이고, 챕터는 통째로 바꾸며 구간은 그대로 둔다", async () => {
  await markers.saveChapters("m", [{ label: "인트로", startSec: 0, endSec: 20 }, { label: "본편", startSec: 20, endSec: 300 }]);
  let saved = await markers.getMarkers("m");
  assert.deepEqual(saved.segments.map(s => s.id), ["old"]);
  assert.deepEqual(saved.chapters.map(c => c.label), ["인트로", "본편"]);

  await markers.saveChapters("m", [{ label: "새 챕터", startSec: 0, endSec: 300 }]);
  saved = await markers.getMarkers("m");
  assert.deepEqual(saved.chapters.map(c => c.label), ["새 챕터"]);
  assert.equal(saved.segments.length, 1);

  // 쇼츠 하이라이트는 구간만, 홈 검색은 구간·챕터 모두
  assert.deepEqual([...(await markers.getFirstMarkers()).values()].map(m => m.label), ["킬링파트"]);
  assert.deepEqual((await markers.getMarkerLabels()).get("m"), [{ label: "새 챕터", startSec: 0 }, { label: "킬링파트", startSec: 30 }]);
});

test("탐색 미리보기: 간격은 길이/100(최소 2초), 처음 요청하면 만들기 시작하고 다 되면 정보를 돌려준다", async () => {
  assert.equal(preview.previewInterval(60), 2);
  assert.equal(preview.previewInterval(3600), 36);

  const video = path.join(tempDir, "clip.mp4");
  execFileSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=12:size=640x360:rate=24", "-g", "24", "-pix_fmt", "yuv420p", "-y", video]);
  const media = { id: "clip", filePath: video, durationSec: 12 };
  assert.equal(await preview.getPreviewInfo(media), null);
  assert.equal(await preview.requestPreview(media), "pending");
  assert.equal(await preview.requestPreview(media), "pending"); // 같은 영상을 두 번 만들지 않는다

  for (let i = 0; i < 200 && await preview.requestPreview(media) !== "ready"; i++) await new Promise(r => setTimeout(r, 50));
  const info = await preview.getPreviewInfo(media);
  assert.ok(info, "미리보기 이미지가 만들어져야 합니다");
  assert.equal(info.interval, 2);
  assert.match(info.src, /^\/api\/stream\?id=clip&type=preview&v=\d+$/);
  const image = fs.readFileSync(path.join(tempDir, "clip.preview.jpg"));
  assert.equal(image.readUInt16BE(0), 0xffd8, "JPG 파일이어야 합니다");

  assert.equal(await preview.requestPreview({ id: "audio", filePath: path.join(tempDir, "a.mp3"), durationSec: 10 }), "unavailable");
  assert.equal(await preview.requestPreview({ id: "nolen", filePath: video, durationSec: null }), "unavailable");
});
