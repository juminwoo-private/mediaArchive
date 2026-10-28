const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), Module = require("node:module");
const { EventEmitter } = require("node:events"), ts = require("typescript");
const root = path.resolve(__dirname, "..");
function modules(stubs = {}) {
  const cache = new Map();
  const read = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module); cache.set(filename, mod); mod.paths = module.paths;
    mod.require = name => Object.hasOwn(stubs, name) ? stubs[name] : name.startsWith("@/") ? read(path.join(root, name.slice(2) + ".ts")) : require(name);
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
    return mod.exports;
  };
  return file => read(path.join(root, file));
}
const load = modules(), { alignLyrics, lyricsSource, preciseLyricsAlignment, preciseRetryAnchors, retryPreciseLyricsAlignment, estimateMissingLyrics, lyricsRetryRanges, retryLyricsAlignment, savedLyricsAlignment } = load("lib/lyrics-alignment.ts"), { parseLyrics, activeLyricIndex, lyricsToVtt } = load("lib/lyrics.ts");
test("노래의 실제 단어 시각으로 가사를 대조하고 반복 후렴·도입부·간주를 구별한다", () => {
  const result = alignLyrics("[Verse]\n오늘은 떠날래!\n내일은 더 빛나\n오늘은 떠날래!", [
    { start: 0, end: 1, text: "뮤직비디오를 소개합니다" }, { start: 3, end: 5, text: "오늘은 떠날래" },
    { start: 9, end: 12, text: "내일은 더 빛나" }, { start: 16, end: 18, text: "오늘은 떠날래" },
  ], 22);
  assert.equal(result.matchedLines, 3); assert.equal(result.totalLines, 3);
  const parsed = parseLyrics(result.lyrics);
  assert.deepEqual(parsed.cues.map(c => [c.start, c.end]), [[3, 5], [9, 12], [16, 18]]);
  for (const time of [0, 2, 5, 8, 12, 15, 18, 21]) assert.equal(activeLyricIndex(parsed.cues, time, 0), -1);
  assert.deepEqual(parsed.cues.map(c => c.text), ["오늘은 떠날래!", "내일은 더 빛나", "오늘은 떠날래!"]);
});
test("인식되지 않은 줄은 임의의 시간을 만들지 않고 원문·미대조 줄을 보존한다", () => {
  const source = "검은 밤을 날아서\n좋은 일만 가득하길\n푸른 바다 저멀리";
  const result = alignLyrics(source, [{ start: 10, end: 12, text: "검은밤을날아서" }, { start: 20, end: 23, text: "푸른바다저멀리" }], 30);
  assert.equal(result.matchedLines, 2); assert.equal(result.totalLines, 3);
  assert.deepEqual(result.unmatchedLines, ["좋은 일만 가득하길"]);
  assert.deepEqual(parseLyrics(result.lyrics).cues.map(c => c.start), [10, 20]);
  assert.equal(source.split("\n").length, 3);
  const retry = alignLyrics(result.lyrics, [
    { start: 10, end: 12, text: "검은밤을날아서" }, { start: 14, end: 17, text: "좋은일만가득하길" }, { start: 20, end: 23, text: "푸른바다저멀리" },
  ], 30);
  assert.equal(retry.totalLines, 3); assert.equal(retry.matchedLines, 3);
  assert.deepEqual(parseLyrics(retry.lyrics).cues.map(c => c.text), source.split("\n"));
});
test("일치 부족·무음·너무 큰 대조 입력을 거절하며 영문 대소문자와 문장부호를 정규화한다", () => {
  assert.throws(() => alignLyrics("완전히 다른 노래입니다", [{ start: 1, end: 2, text: "xyz" }], 10), /일치/);
  assert.throws(() => alignLyrics("노래 가사", [], 10), /음성/);
  assert.throws(() => alignLyrics("a".repeat(6000), [{ start: 1, end: 2, text: "b".repeat(6000) }], 10), /너무 깁니다/);
  const result = alignLyrics("Hello, WORLD!", [{ start: 2, end: 3, text: "hello" }, { start: 4, end: 5, text: "world" }], 8);
  assert.equal(result.matchedLines, 1); assert.equal(parseLyrics(result.lyrics).cues[0].text, "Hello, WORLD!");
});

const partialSource = "검은 밤을 날아서\n좋은 일만 가득하길\n푸른 바다 저멀리";
function partialResult() {
  return alignLyrics(partialSource, [{ start: 10.123, end: 12.456, text: "검은밤을날아서" }, { start: 20.789, end: 23.012, text: "푸른바다저멀리" }], 30);
}
test("미감지 부분만 대조해 기존 시각을 밀리초까지 유지하고 이웃 구간을 재배정하지 않는다", () => {
  const before = partialResult(), ranges = lyricsRetryRanges(before.lyrics, 30);
  assert.deepEqual(ranges, [{ start: 12.456, end: 20.789, fromLine: 1, toLine: 2, text: "좋은 일만 가득하길" }]);
  const after = retryLyricsAlignment(before.lyrics, [{ range: ranges[0], words: [
    { start: 10, end: 12, text: "좋은일만가득하길" }, // 앞 구간의 동일 문구는 사용하지 않는다.
    { start: 15, end: 18, text: "좋은일만가득하길" },
    { start: 21, end: 23, text: "좋은일만가득하길" },
  ] }], 30);
  assert.equal(after.matchedLines, 3); assert.deepEqual(after.unmatchedLines, []);
  const oldCues = parseLyrics(before.lyrics).cues, newCues = parseLyrics(after.lyrics).cues;
  assert.deepEqual(newCues[0], oldCues[0]); assert.deepEqual(newCues[2], oldCues[1]);
  assert.deepEqual([newCues[1].start, newCues[1].end], [15, 18]);
  const noMatch = retryLyricsAlignment(before.lyrics, [{ range: ranges[0], words: [] }], 30);
  assert.equal(noMatch.lyrics, before.lyrics.trim()); assert.equal(noMatch.matchedLines, 2);
});
test("저장한 부분 결과와 초기 버전 VTT에서 누락 목록을 복원하며 반복 후렴의 행 ID를 유지한다", () => {
  const before = partialResult();
  const legacy = before.lyrics.replace(/\nNOTE MEDIA_ARCHIVE_LYRICS_ALIGNMENT\n[^\n]+\n?/, "");
  assert.deepEqual(savedLyricsAlignment(legacy).unmatchedLines, ["좋은 일만 가득하길"]);
  assert.deepEqual(lyricsRetryRanges(legacy, 30), lyricsRetryRanges(before.lyrics, 30));
  const repeated = "처음 가사를 불러\n다시 돌아와 줘\n다시 돌아와 줘\n마지막 노래를 불러";
  const baseline = alignLyrics(repeated, [
    { start: 2, end: 4, text: "처음가사를불러" }, { start: 10, end: 12, text: "다시돌아와줘" }, { start: 20, end: 22, text: "마지막노래를불러" },
  ], 25);
  const range = lyricsRetryRanges(baseline.lyrics, 25)[0];
  const restored = retryLyricsAlignment(baseline.lyrics, [{ range, words: [{ start: range.start + 1, end: range.end - 1, text: "다시돌아와줘" }] }], 25);
  assert.equal(restored.matchedLines, 4);
  const cues = parseLyrics(restored.lyrics).cues;
  assert.deepEqual(cues.filter(c => c.start === 10 || c.start === 2 || c.start === 20), parseLyrics(baseline.lyrics).cues);
  assert.deepEqual(savedLyricsAlignment(restored.lyrics).unmatchedLines, []);
});

test("정밀 정렬은 느린 12초 가사와 기존 경계 밖의 누락을 살리고 낮은 음소 일치도는 제외한다", () => {
  const before = partialResult();
  const result = preciseLyricsAlignment(before.lyrics, [
    { index: 0, start: 10, end: 12, score: .5, coverage: .7 },
    { index: 1, start: 14, end: 26, score: .3, coverage: .5 },
    { index: 2, start: 27, end: 29, score: .5, coverage: .7 },
  ], 30);
  assert.equal(result.matchedLines, 3); assert.equal(result.totalLines, 3);
  assert.deepEqual(parseLyrics(result.lyrics).cues.map(c => [c.start, c.end]), [[10, 12], [14, 26], [27, 29]]);
  assert.equal(savedLyricsAlignment(result.lyrics).unmatchedLines.length, 0);
  const rejected = preciseLyricsAlignment(before.lyrics, [
    { index: 0, start: 10, end: 12, score: .5, coverage: .7 },
    { index: 1, start: 14, end: 18, score: .06, coverage: .07 },
    { index: 2, start: 20, end: 23, score: .5, coverage: .7 },
  ], 30);
  assert.deepEqual(rejected.unmatchedLines, ["좋은 일만 가득하길"]);
  for (const data of [[{ index: 0, start: 0, end: 31, score: .5, coverage: 1 }], [{ index: 3, start: 1, end: 2, score: .5, coverage: 1 }], [{ index: 0, start: NaN, end: 2, score: .5, coverage: 1 }]]) assert.throws(() => preciseLyricsAlignment(before.lyrics, data, 30), /정밀/);
  assert.throws(() => preciseLyricsAlignment(before.lyrics, [{ index: 0, start: 1, end: 5, score: .5, coverage: 1 }, { index: 1, start: 4, end: 8, score: .5, coverage: 1 }], 30), /겹칩니다/);
  assert.throws(() => preciseLyricsAlignment(before.lyrics, [{ index: 0, start: 1, end: 5, score: .05, coverage: .1 }], 30), /음성 기준점/);
});

const timedReference = (lines, step = 10) => lines.map((text, index) => `[${String(Math.floor(index * step / 60)).padStart(2, "0")}:${String(index * step % 60).padStart(2, "0")}.00]${text}`).join("\n") + `\n[${String(Math.floor(lines.length * step / 60)).padStart(2, "0")}:${String(lines.length * step % 60).padStart(2, "0")}.00]`;
test("앞뒤가 잘린 라이브는 음성 기준점으로 LRC를 보정하고 영상 밖 가사·원음원 시간도 보존한다", () => {
  const lines = Array.from({ length: 8 }, (_, index) => `서로 다른 원문 가사 ${index}`), raw = timedReference(lines);
  const data = [2, 3, 4, 5].map(index => ({ index, start: (index - 2) * 10, end: (index - 2) * 10 + 2, score: .5, coverage: .7 }));
  const result = preciseLyricsAlignment(raw, data, 35);
  assert.equal(result.matchedLines, 4); assert.equal(result.totalLines, 8); assert.deepEqual(result.unmatchedLines, []);
  assert.deepEqual(result.omittedLines, [lines[0], lines[1], lines[6], lines[7]]);
  assert.equal(result.referenceFit.offsetSeconds, -20);
  assert.deepEqual(parseLyrics(result.lyrics).cues.map(c => [c.start, c.end]), [[0, 10], [10, 20], [20, 30], [30, 35]]);
  assert.deepEqual(lyricsSource(result.lyrics).reference, lyricsSource(raw).reference);
  assert.deepEqual(savedLyricsAlignment(result.lyrics).omittedLines, result.omittedLines);
  assert.deepEqual(savedLyricsAlignment(result.lyrics).unmatchedLines, []);
  const full = preciseLyricsAlignment(result.lyrics, Array.from({ length: 8 }, (_, index) => ({ index, start: index * 10, end: index * 10 + 2, score: .5, coverage: .7 })), 80);
  assert.equal(full.matchedLines, 8); assert.deepEqual(full.unmatchedLines, []);
});
test("라이브 템포 차이와 잘못된 기준점 하나를 보정하고 반복 후렴만으로 전체 시간을 추측하지 않는다", () => {
  const lines = Array.from({ length: 10 }, (_, index) => `구별되는 노래 문장 ${index}`), raw = timedReference(lines);
  const data = [1, 3, 5, 7].map(index => ({ index, start: .8 * index * 10 - 8, end: .8 * index * 10 - 6, score: .5, coverage: .7 }));
  data.push({ index: 8, start: 61, end: 63, score: .6, coverage: .8 });
  const result = preciseLyricsAlignment(raw, data, 64);
  assert.equal(result.matchedLines, 8); assert.equal(result.referenceFit.speed, .8); assert.equal(result.referenceFit.anchorCount, 4);
  assert.equal(parseLyrics(result.lyrics).cues.at(-1).start, 56);
  const chorus = timedReference(Array(6).fill("같은 후렴을 다시 불러"));
  const repeated = preciseLyricsAlignment(chorus, [0, 2, 4].map(index => ({ index, start: index * 10, end: index * 10 + 2, score: .5, coverage: .7 })), 60);
  assert.equal(repeated.referenceFit, undefined); assert.equal(repeated.matchedLines, 3);
  const uncertain = preciseLyricsAlignment(raw, [{ index: 2, start: 5, end: 7, score: .5, coverage: .7 }, { index: 3, start: 30, end: 32, score: .5, coverage: .7 }, { index: 4, start: 35, end: 37, score: .5, coverage: .7 }, { index: 5, start: 60, end: 62, score: .5, coverage: .7 }], 80);
  assert.equal(uncertain.referenceFit, undefined); assert.equal(uncertain.matchedLines, 4);
});

let dir, sync, media, ffmpegCalls = [], whisperCalls = [], precisionCalls = [], precisionInput = null, precisionData = null, fail = false, segments = null, user = { id: "owner", role: "USER" }, previousAlignDir;
const source = "오늘은 떠날래\n내일은 더 빛나";
function fakeSpawn(command, args) {
  const child = new EventEmitter(); child.stderr = new EventEmitter(); child.stdout = new EventEmitter(); child.kill = () => { child.killed = true; child.emit("close", null); return true; };
  setImmediate(() => {
    if (child.killed) return;
    if (command === "fake-ffmpeg") { ffmpegCalls.push(args); fs.writeFileSync(args.at(-1), "wav"); }
    else if (args.includes("--output")) {
      precisionCalls.push(args);
      if (fail) { child.emit("close", 1); return; }
      child.stdout.emit("data", '{"progress":'); child.stdout.emit("data", '0.4}\n');
      precisionInput = JSON.parse(fs.readFileSync(args[args.indexOf("--input") + 1], "utf8"));
      fs.writeFileSync(args[args.indexOf("--output") + 1], JSON.stringify(precisionData ?? [
        { index: 0, start: 10, end: 12, score: .5, coverage: .7 }, { index: 1, start: 14, end: 18, score: .5, coverage: .7 }, { index: 2, start: 20, end: 23, score: .5, coverage: .7 },
      ]));
    }
    else { whisperCalls.push(args); if (fail) { child.emit("close", 1); return; } fs.writeFileSync(args[args.indexOf("-of") + 1] + ".json", JSON.stringify({ transcription: segments ?? [
      { offsets: { from: 2000, to: 4000 }, text: "오늘은 떠날래" }, { offsets: { from: 7000, to: 9000 }, text: "내일은 더 빛나" },
    ] })); }
    child.emit("close", 0);
  }); return child;
}
let apiLoad;
test.before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lyrics-sync-test-"));
  previousAlignDir = process.env.LYRICS_ALIGN_DIR; process.env.LYRICS_ALIGN_DIR = dir;
  fs.mkdirSync(path.join(dir, ".venv", process.platform === "win32" ? "Scripts" : "bin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "models"));
  for (const file of [path.join(dir, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"), path.join(dir, "models", "model.pt"), path.join(dir, "ready.json")]) fs.writeFileSync(file, "test");
  const video = path.join(dir, "한글 노래.mp4"); fs.writeFileSync(video, "video");
  media = { id: "song", filePath: video, durationSec: 10, type: "VIDEO", userId: "owner" };
  apiLoad = modules({
    "node:child_process": { spawn: fakeSpawn },
    "@/lib/downloader": { findFfmpeg: () => "fake-ffmpeg" },
    "@/lib/auto-subtitles": { whisperPaths: () => ({ cli: "fake-whisper", model: "fake-model" }) },
    "@/lib/media-probe": { probeMediaInfo: async () => ({ durationSec: 10 }) },
    "@/lib/media-files": { resolveMediaPath: value => value },
    "@/lib/prisma": { prisma: { media: { findFirst: async ({ where }) => where.id === "hidden" && !user?.secretMode ? null : { ...media, id: where.id } } } },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/api-auth": { getSessionUser: async () => user, canEditMedia: (u, m) => u && (u.role === "ADMIN" || u.id === m.userId), unauthorized: () => Response.json({}, { status: 401 }), notFound: () => Response.json({}, { status: 404 }), forbidden: () => Response.json({}, { status: 403 }) },
  });
  sync = apiLoad("lib/lyrics-sync.ts");
});
test.after(() => { if (previousAlignDir === undefined) delete process.env.LYRICS_ALIGN_DIR; else process.env.LYRICS_ALIGN_DIR = previousAlignDir; if (dir && path.dirname(dir) === os.tmpdir() && path.basename(dir).startsWith("lyrics-sync-test-")) fs.rmSync(dir, { recursive: true, force: true }); });
async function completed(id, uid = "owner") {
  for (let count = 0; count < 100; count++) { const info = sync.lyricsSyncInfo(id, uid); if (!["queued", "running"].includes(info.status)) return info; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw new Error("Job timeout");
}
test("로컬 FFmpeg·Whisper만 사용해 비동기 자동 싱크를 만들고 기존 영상·가사는 수정하지 않는다", async () => {
  const originalFetch = global.fetch; global.fetch = () => { throw new Error("No external request allowed"); };
  try {
    const initial = sync.requestLyricsSync(media, "owner", source);
    const duplicate = sync.requestLyricsSync(media, "owner", source);
    assert.equal(initial.id, duplicate.id);
    assert.throws(() => sync.requestLyricsSync(media, "owner", source + "변경"), /취소/);
    const info = await completed(media.id);
    assert.equal(info.status, "done"); assert.equal(info.result.matchedLines, 2);
    assert.equal(info.sourceLyrics, source); assert.equal(info.progress, 1);
    assert.ok(whisperCalls[0].includes("-sow")); assert.equal(whisperCalls[0][whisperCalls[0].indexOf("-ml") + 1], "1");
    assert.equal(fs.existsSync(ffmpegCalls[0].at(-1)), false);
    assert.equal(fs.readFileSync(media.filePath, "utf8"), "video");
    assert.equal(sync.lyricsSyncInfo(media.id, "another-user").status, "none");
  } finally { global.fetch = originalFetch; }
});
test("취소·실행 실패에는 결과를 적용하지 않으며 빈 가사·없는 파일을 거절한다", async () => {
  assert.throws(() => sync.requestLyricsSync(media, "owner", ""), /가사/);
  assert.throws(() => sync.requestLyricsSync({ ...media, filePath: path.join(dir, "missing") }, "owner", source), /파일/);
  sync.requestLyricsSync({ ...media, id: "cancel" }, "owner", source); assert.equal(sync.cancelLyricsSync("cancel", "owner"), true);
  assert.equal((await completed("cancel")).status, "cancelled"); assert.equal(sync.lyricsSyncInfo("cancel", "owner").result, null);
  fail = true; sync.requestLyricsSync({ ...media, id: "failure" }, "owner", source);
  const info = await completed("failure"); fail = false;
  assert.equal(info.status, "failed"); assert.equal(info.result, null);
  assert.equal(sync.cancelLyricsSync("failure", "owner"), false);
});
test("저장 결과에서 이어서 누락 구간만 추출·재인식하며 취소·실패해도 기존 결과가 남는다", async () => {
  const before = partialResult(), song = { ...media, durationSec: 30, id: "retry-saved" };
  const restored = sync.lyricsSyncInfo(song.id, "owner", before.lyrics);
  assert.equal(restored.status, "done"); assert.equal(restored.result.matchedLines, 2);
  assert.deepEqual(restored.result.unmatchedLines, ["좋은 일만 가득하길"]);
  const ffmpegCount = ffmpegCalls.length, whisperCount = whisperCalls.length;
  // 추출 시작점 9.456초 기준, 원본 영상의 15~18초에 해당한다.
  segments = [{ offsets: { from: 5544, to: 8544 }, text: "좋은일만가득하길" }];
  try {
    sync.requestLyricsSync(song, "owner", before.lyrics, true);
    const info = await completed(song.id);
    assert.equal(info.status, "done"); assert.equal(info.result.matchedLines, 3);
    const args = ffmpegCalls[ffmpegCount];
    assert.equal(Number(args[args.indexOf("-ss") + 1]), 9.456);
    assert.ok(Number(args[args.indexOf("-t") + 1]) < song.durationSec); assert.ok(args.includes("-af"));
    assert.equal(ffmpegCalls.length - ffmpegCount, 1);
    assert.equal(whisperCalls[whisperCount][whisperCalls[whisperCount].indexOf("-l") + 1], "ko");
    const cues = parseLyrics(info.result.lyrics).cues;
    assert.deepEqual(cues[0], parseLyrics(before.lyrics).cues[0]); assert.deepEqual(cues[2], parseLyrics(before.lyrics).cues[1]);
    assert.throws(() => sync.requestLyricsSync(song, "owner", before.lyrics, true), /미감지/);
    const cancelled = { ...song, id: "retry-cancel" };
    sync.requestLyricsSync(cancelled, "owner", before.lyrics, true); sync.cancelLyricsSync(cancelled.id, "owner");
    assert.equal((await completed(cancelled.id)).result.lyrics, before.lyrics.trim());
    fail = true;
    sync.requestLyricsSync({ ...song, id: "retry-failed" }, "owner", before.lyrics, true);
    const failed = await completed("retry-failed");
    assert.equal(failed.status, "failed"); assert.equal(failed.result.lyrics, before.lyrics.trim());
  } finally { segments = null; fail = false; }
});
test("초기 버전에서 원문 NOTE 없이 만든 메모리 결과도 이전 원문으로 복원해 재시도한다", async () => {
  const before = partialResult();
  const legacy = before.lyrics.replace(/\nNOTE MEDIA_ARCHIVE_LYRICS_SOURCE\n[^\n]+\n?/, "").replace(/\nNOTE MEDIA_ARCHIVE_LYRICS_ALIGNMENT\n[^\n]+\n?/, "");
  global.__lyricsSync.set("legacy-job:owner", { id: "old", status: "done", sourceLyrics: partialSource, progress: 1, notice: "", result: { ...before, lyrics: legacy }, controller: new AbortController() });
  const info = sync.lyricsSyncInfo("legacy-job", "owner", legacy);
  assert.equal(info.result.totalLines, 3); assert.equal(info.sourceLyrics, legacy.trim());
  assert.deepEqual(savedLyricsAlignment(info.result.lyrics).unmatchedLines, ["좋은 일만 가득하길"]);
  segments = [{ offsets: { from: 5544, to: 8544 }, text: "좋은일만가득하길" }];
  try {
    sync.requestLyricsSync({ ...media, id: "legacy-job", durationSec: 30 }, "owner", legacy, true);
    assert.equal((await completed("legacy-job")).result.matchedLines, 3);
  } finally { segments = null; }
});
test("정밀 싱크는 원문을 별도 입력으로 전달하고 외부 요청 없이 기존 경계를 보정한다", async () => {
  const before = partialResult(), song = { ...media, id: "precise-song", durationSec: 30 };
  const originalFetch = global.fetch; global.fetch = () => { throw new Error("No external request allowed"); };
  const whisperCount = whisperCalls.length;
  try {
    assert.equal(sync.lyricsSyncInfo(song.id, "owner", before.lyrics).precisionAvailable, true);
    sync.requestLyricsSync(song, "owner", before.lyrics, false, true);
    assert.throws(() => sync.requestLyricsSync(song, "owner", before.lyrics), /분석 방식/);
    const info = await completed(song.id);
    assert.equal(info.status, "done"); assert.equal(info.precision, true); assert.equal(info.result.matchedLines, 3);
    assert.equal(whisperCalls.length, whisperCount);
    assert.ok(precisionCalls.at(-1).includes("--model-dir"));
    assert.deepEqual(parseLyrics(info.result.lyrics).cues[0], { start: 10, end: 12, text: "검은 밤을 날아서" });
    assert.equal(fs.existsSync(precisionCalls.at(-1).at(-1)), false);
    fail = true;
    sync.requestLyricsSync({ ...song, id: "precise-failed" }, "owner", before.lyrics, false, true);
    assert.equal((await completed("precise-failed")).result.lyrics, before.lyrics.trim());
    fail = false;
    sync.requestLyricsSync({ ...song, id: "precise-cancel" }, "owner", before.lyrics, false, true);
    sync.cancelLyricsSync("precise-cancel", "owner");
    assert.equal((await completed("precise-cancel")).result.lyrics, before.lyrics.trim());
  } finally { fail = false; global.fetch = originalFetch; }
});

test("정밀 재분석은 기존 시간을 기준점으로 전달하고 새로 찾은 줄만 합치며 보컬 분석 정보를 처리한다", async () => {
  const before = partialResult(), song = { ...media, id: "precise-retry", durationSec: 30 };
  const vocalFile = path.join(dir, "models", "955717e8-8726e21a.th");
  fs.writeFileSync(vocalFile, "fixture");
  const whisperCount = whisperCalls.length;
  precisionData = { lines: [{ index: 1, start: 15, end: 18, score: .4, coverage: .6 }], vocalUsed: true };
  try {
    sync.requestLyricsSync(song, "owner", before.lyrics, true, true);
    const info = await completed(song.id);
    assert.equal(info.status, "done"); assert.equal(info.result.matchedLines, 3);
    assert.deepEqual(precisionInput.anchors, preciseRetryAnchors(before.lyrics));
    assert.equal(precisionInput.vocals, true); assert.ok(precisionInput.sourceAudio.endsWith("stereo.wav"));
    assert.equal(whisperCalls.length, whisperCount);
    const cues = parseLyrics(info.result.lyrics).cues, old = parseLyrics(before.lyrics).cues;
    assert.deepEqual(cues[0], old[0]); assert.deepEqual(cues[2], old[1]);
    assert.match(info.notice, /1줄을 추가/); assert.match(info.notice, /보컬도 함께/);
  } finally { precisionData = null; fs.unlinkSync(vocalFile); }
});

test("정밀 재분석은 반복 행 ID·시간 순서를 지키고 낮은 점수·기존 구간 침범을 거절한다", () => {
  const raw = "More\nMore\n마지막 가사";
  const before = preciseLyricsAlignment(raw, [
    { index: 0, start: 1, end: 3, score: .5, coverage: .8 },
    { index: 2, start: 8, end: 10, score: .5, coverage: .8 },
  ], 12);
  for (const item of [
    { index: 1, start: 2, end: 5, score: .9, coverage: 1 },
    { index: 1, start: 4, end: 9, score: .9, coverage: 1 },
    { index: 1, start: 4, end: 6, score: .04, coverage: .1 },
  ]) assert.equal(retryPreciseLyricsAlignment(before.lyrics, [item], 12).lyrics, before.lyrics.trim());
  const after = retryPreciseLyricsAlignment(before.lyrics, [{ index: 1, start: 4, end: 6, score: .4, coverage: .7 }], 12);
  assert.equal(after.matchedLines, 3);
  assert.deepEqual(parseLyrics(after.lyrics).cues.map(cue => cue.start), [1, 4, 8]);
  assert.throws(() => retryPreciseLyricsAlignment(before.lyrics, [{ index: 1, start: NaN, end: 6, score: .5, coverage: .7 }], 12), /時間|시간/);
});

test("정밀 재분석은 라이브의 영상 밖 가사를 다시 추가하지 않고 원음원 기준 시간을 보존한다", () => {
  const lines = Array.from({ length: 8 }, (_, index) => `라이브 고유 가사 ${index}`), raw = timedReference(lines);
  const before = preciseLyricsAlignment(raw, [2, 3, 4, 5].map(index => ({ index, start: (index - 2) * 10, end: (index - 2) * 10 + 2, score: .5, coverage: .7 })), 35);
  const after = retryPreciseLyricsAlignment(before.lyrics, [{ index: 0, start: 3, end: 5, score: .8, coverage: .8 }], 35);
  assert.deepEqual(after.omittedLines, before.omittedLines);
  assert.deepEqual(after.referenceFit, before.referenceFit);
  assert.equal(after.matchedLines, before.matchedLines);
  assert.deepEqual(lyricsSource(after.lyrics).reference, lyricsSource(before.lyrics).reference);
});

test("추정 시간은 확인된 시간을 유지하며 원문·반복 행 ID·추정 표시를 저장 후에도 보존한다", () => {
  const source = "처음\nMore\nMore More\n아주 긴 누락 가사\n마지막";
  const before = preciseLyricsAlignment(source, [
    { index: 0, start: 1, end: 3, score: .5, coverage: .8 },
    { index: 4, start: 16, end: 18, score: .5, coverage: .8 },
  ], 20);
  const after = estimateMissingLyrics(before.lyrics, 20), cues = parseLyrics(after.lyrics).cues;
  assert.equal(after.matchedLines, 2); assert.equal(after.estimatedLines.length, 3); assert.deepEqual(after.unmatchedLines, []);
  assert.deepEqual(cues.map(cue => cue.text), source.split('\n'));
  assert.deepEqual(cues[0], parseLyrics(before.lyrics).cues[0]); assert.deepEqual(cues[4], parseLyrics(before.lyrics).cues[1]);
  assert.ok(cues.slice(1, 4).every(cue => cue.estimated));
  assert.ok(cues.every((cue, index) => !index || cue.start >= cues[index - 1].end));
  assert.ok(cues[2].end - cues[2].start > cues[1].end - cues[1].start);
  const restored = savedLyricsAlignment(after.lyrics);
  assert.equal(restored.matchedLines, 2); assert.equal(restored.estimatedLines.length, 3);
  assert.deepEqual(preciseRetryAnchors(after.lyrics).map(cue => cue.index), [0, 4]);
  assert.equal(lyricsRetryRanges(after.lyrics, 20).length, 1);
  assert.match(lyricsToVtt(cues, 0, 20), /<c\.estimated>More<\/c>/);
  const refined = retryPreciseLyricsAlignment(after.lyrics, [{ index: 2, start: 8, end: 10, score: .5, coverage: .8 }], 20);
  assert.equal(refined.matchedLines, 3); assert.equal(refined.estimatedLines.length, 2);
  assert.equal(parseLyrics(refined.lyrics).cues[2].estimated, undefined);
  assert.equal(estimateMissingLyrics(after.lyrics, 20).lyrics, after.lyrics);
});

test("추정 시간은 공간이 없는 행·영상 밖 행을 만들지 않고 음성 기준점이 없으면 거절한다", () => {
  assert.throws(() => estimateMissingLyrics('원문만 있는 가사', 20), /먼저 음성/);
  const before = preciseLyricsAlignment('시작\n누락\n끝', [{ index: 0, start: 1, end: 3, score: .5, coverage: .8 }, { index: 2, start: 3, end: 5, score: .5, coverage: .8 }], 10);
  assert.deepEqual(estimateMissingLyrics(before.lyrics, 10).unmatchedLines, ['누락']);
  const lines = Array.from({ length: 8 }, (_, index) => `라이브 고유 가사 ${index}`);
  const live = preciseLyricsAlignment(timedReference(lines), [2, 3, 4, 5].map(index => ({ index, start: (index - 2) * 10, end: (index - 2) * 10 + 2, score: .5, coverage: .7 })), 35);
  assert.deepEqual(estimateMissingLyrics(live.lyrics, 35).omittedLines, live.omittedLines);
});

test("추정 시간만 채우는 요청은 오디오를 다시 분석하지 않고 선택 시 분석 종료 뒤에도 자동 배정한다", async () => {
  const before = partialResult(), song = { ...media, id: 'estimate-only', durationSec: 30 };
  const ffmpegCount = ffmpegCalls.length, whisperCount = whisperCalls.length, preciseCount = precisionCalls.length;
  const info = sync.estimateLyricsSync(song, 'owner', before.lyrics);
  assert.equal(info.result.matchedLines, 2); assert.equal(info.result.estimatedLines.length, 1);
  assert.equal(ffmpegCalls.length, ffmpegCount); assert.equal(whisperCalls.length, whisperCount); assert.equal(precisionCalls.length, preciseCount);
  precisionData = [{ index: 0, start: 10, end: 12, score: .5, coverage: .8 }, { index: 2, start: 20, end: 23, score: .5, coverage: .8 }];
  try {
    sync.requestLyricsSync({ ...song, id: 'estimate-after' }, 'owner', partialSource, false, true, true);
    const completedInfo = await completed('estimate-after');
    assert.equal(completedInfo.status, 'done'); assert.equal(completedInfo.result.matchedLines, 2); assert.equal(completedInfo.result.estimatedLines.length, 1);
    assert.match(completedInfo.notice, /추정 시간을 자동 배정/);
    sync.requestLyricsSync(song, 'owner', info.result.lyrics, true, true, true);
    assert.equal((await completed(song.id)).status, 'done');
  } finally { precisionData = null; }
});
test("이전 분석 초안이 있어도 현재 등록한 LRC의 원음원 시간을 사용해 라이브를 보정한다", async () => {
  const lines = Array.from({ length: 8 }, (_, index) => `라이브 원문 가사 ${index}`), raw = timedReference(lines);
  const legacy = alignLyrics(lines.join("\n"), lines.slice(0, 4).map((text, index) => ({ text, start: index * 5 + 1, end: index * 5 + 3 })), 35);
  global.__lyricsSync.set("live-reference:owner", { id: "old", status: "done", sourceLyrics: raw, progress: 1, notice: "", result: legacy, controller: new AbortController() });
  precisionData = [2, 3, 4, 5].map(index => ({ index, start: (index - 2) * 10, end: (index - 2) * 10 + 2, score: .5, coverage: .7 }));
  try {
    sync.requestLyricsSync({ ...media, id: "live-reference", durationSec: 35 }, "owner", raw, false, true);
    const info = await completed("live-reference");
    assert.equal(info.status, "done"); assert.equal(info.result.matchedLines, 4); assert.equal(info.result.omittedLines.length, 4);
    assert.deepEqual(precisionInput.lines, lines); assert.match(info.notice, /라이브 시간 보정/);
  } finally { precisionData = null; }
});
test("자동 싱크 API는 모든 동작에 인증·등록자 권한·숨긴 영상 접근과 비공개 캐시를 적용한다", async () => {
  const api = apiLoad("app/api/media/[id]/lyrics-sync/route.ts"), ctx = id => ({ params: Promise.resolve({ id }) });
  const req = (lyrics = source) => new Request("http://local/api", { method: "POST", body: JSON.stringify({ lyrics }), headers: { "Content-Type": "application/json" } });
  for (const method of ["GET", "POST", "DELETE"]) {
    user = null; assert.equal((await api[method](req(), ctx("song"))).status, 401);
    user = { id: "other", role: "USER" }; assert.equal((await api[method](req(), ctx("song"))).status, 403);
    user = { id: "owner", role: "USER" }; assert.equal((await api[method](req(), ctx("hidden"))).status, 404);
  }
  const invalid = await api.POST(req(123), ctx("song")); assert.equal(invalid.status, 400);
  assert.equal((await api.POST(new Request("http://local/api", { method: "POST", body: JSON.stringify({ lyrics: source, retryOnly: "true" }) }), ctx("song"))).status, 400);
  assert.equal((await api.POST(new Request("http://local/api", { method: "POST", body: JSON.stringify({ lyrics: source, precision: "true" }) }), ctx("song"))).status, 400);
  for (const option of ['fillEstimates', 'estimateOnly']) assert.equal((await api.POST(new Request('http://local/api', { method: 'POST', body: JSON.stringify({ lyrics: source, [option]: 'true' }) }), ctx('song'))).status, 400);
  const oldDuration = media.durationSec;
  try {
    media.durationSec = 30;
    const estimated = await api.POST(new Request('http://local/api', { method: 'POST', body: JSON.stringify({ lyrics: partialResult().lyrics, estimateOnly: true }) }), ctx('estimate-api'));
    assert.equal(estimated.status, 200);
    assert.equal((await estimated.json()).result.estimatedLines.length, 1);
  } finally { media.durationSec = oldDuration; }
  media.lyrics = partialResult().lyrics;
  const saved = await (await api.GET(req(), ctx("saved-api"))).json();
  assert.equal(saved.status, "done"); assert.equal(saved.result.matchedLines, 2);
  delete media.lyrics;
  const info = await api.GET(req(), ctx("song")); assert.equal(info.status, 200); assert.match(info.headers.get("Cache-Control"), /private, no-store/);
  assert.equal((await api.POST(req(), ctx("api-job"))).status, 200); await completed("api-job");
});
