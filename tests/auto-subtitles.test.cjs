// 자동 번역 자막 (lib/auto-subtitles.ts): ffmpeg·whisper·Gemini를 가짜로 대신해 처리 순서·정리·번역·이어 만들기를 확인한다
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");

const savedEnv = Object.fromEntries(["WHISPER_DIR", "GEMINI_API_KEY", "GEMINI_SUMMARY_MODEL"].map(key => [key, process.env[key]]));
const originalFetch = global.fetch;
let tempDir, load, quotaLeft = Infinity;
const calls = { ffmpeg: [], whisper: [] };
class QuotaError extends Error {}

function modules(stubs) {
  const cache = new Map();
  const read = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.paths = module.paths;
    mod.require = name => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      if (name.startsWith("@/")) return read(path.resolve(root, name.slice(2) + ".ts"));
      return require(name);
    };
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
    return mod.exports;
  };
  return filename => read(path.resolve(root, filename));
}

// 가짜 프로그램: ffmpeg는 wav를 만들고, whisper는 구간마다 "w{번호}-a/b" 두 줄을 일본어로 받아쓴 JSON을 만든다
let language = "ja";
let detectedLanguage;
let silentWindows = new Set();
function fakeSpawn(command, args) {
  const proc = new EventEmitter();
  proc.stderr = new EventEmitter();
  setImmediate(() => {
    if (command.endsWith("ffmpeg.exe")) {
      calls.ffmpeg.push(args);
      fs.writeFileSync(args.at(-1), "wav");
    } else {
      calls.whisper.push(args);
      const wav = args[args.indexOf("-f") + 1];
      const window = Number(path.basename(wav).match(/w(\d+)/)[1]);
      const out = args[args.indexOf("-of") + 1];
      const sourceLanguage = args[args.indexOf("-l") + 1];
      const detected = detectedLanguage ? detectedLanguage(window, sourceLanguage) : language;
      fs.writeFileSync(`${out}.json`, JSON.stringify({ result: { language: detected }, transcription: silentWindows.has(window) ? [] : [
        { offsets: { from: 1000, to: 3000 }, text: ` w${window}-a ` },
        { offsets: { from: 3000, to: 5000 }, text: ` w${window}-a ` }, // 바로 앞과 같은 줄 (버림)
        { offsets: { from: 5000, to: 7000 }, text: "ご視聴ありがとうございました" }, // 흔한 환청 (버림)
        { offsets: { from: 7000, to: 9000 }, text: `w${window}-b` },
      ] }));
    }
    proc.emit("close", 0);
  });
  return proc;
}

function gemini(lines) {
  return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(lines.map(line => `KO:${line}`)) }] } }] });
}

test.before(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-sub-test-"));
  const whisperDir = path.join(tempDir, "whisper");
  fs.mkdirSync(path.join(whisperDir, "bin", "Release"), { recursive: true });
  fs.mkdirSync(path.join(whisperDir, "models"), { recursive: true });
  fs.writeFileSync(path.join(whisperDir, "bin", "Release", "whisper-cli.exe"), "");
  fs.writeFileSync(path.join(whisperDir, "models", "ggml-large-v3-turbo-q8_0.bin"), "");
  Object.assign(process.env, { WHISPER_DIR: whisperDir, GEMINI_API_KEY: "test", GEMINI_SUMMARY_MODEL: "gemini-3.5-flash-lite" });
  load = modules({
    child_process: { spawn: fakeSpawn },
    "@/lib/downloader": { findFfmpeg: () => "C:/fake/ffmpeg.exe" },
    "@/lib/media-probe": { probeMediaInfo: async () => ({ durationSec: null }) },
    "@/lib/discovery-quota": {
      DiscoveryQuotaError: QuotaError,
      reserveDiscoveryQuota: async () => { if (quotaLeft-- <= 0) throw new QuotaError("한도"); },
      blockDiscoveryQuota: async () => {},
    },
  });
});

test.after(() => {
  global.fetch = originalFetch;
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  if (tempDir?.startsWith(path.join(os.tmpdir(), "auto-sub-test-"))) fs.rmSync(tempDir, { recursive: true, force: true });
});

const waitFor = async (auto, media, statuses) => {
  for (let i = 0; i < 200; i++) {
    const info = auto.autoSubtitleInfo(media, Infinity);
    if (statuses.includes(info.status)) return info;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error("작업이 끝나지 않음");
};

test("받아쓰기 결과에서 빈 줄·환청·바로 앞과 같은 줄을 버리고, 번역은 처음엔 작게 그다음엔 크게 묶는다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const state = { version: 1, lang: "ja", windows: 1, windowsDone: [], cues: [], seq: 0, complete: false, notice: "" };
  auto.addCues(state, [{ start: 0, end: 1, text: "  " }, { start: 1, end: 2, text: "...♪" }, { start: 2, end: 3, text: "Thank you for watching!" }, { start: 3, end: 4, text: "안녕" }, { start: 4, end: 5, text: "안녕" }, { start: 5, end: 5, text: "길이 0" }]);
  assert.deepEqual(state.cues.map(c => c.text), ["안녕"]);
  for (let i = 0; i < 200; i++) state.cues.push({ id: state.cues.length, start: i + 10, end: i + 11, text: `line${i}` });
  const batches = [];
  global.fetch = async (_url, options) => { const lines = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).lines; batches.push(lines.length); return gemini(lines); };
  await auto.translatePending(state, "제목", false);
  // 첫 묶음 30줄로 빨리 보여 주고, 남은 171줄은 150줄씩
  assert.deepEqual(batches, [30, 150]);
  assert.equal(state.cues.filter(c => c.ko === undefined).length, 21);
  await auto.translatePending(state, "제목", true);
  assert.deepEqual(batches, [30, 150, 21]);
  assert.equal(state.cues[0].ko, "KO:안녕");
  assert.equal(state.seq, 201);
  // 줄 수가 맞지 않거나 안전 필터로 막히면 원문을 그대로 쓴다
  const blocked = { version: 1, lang: "ja", windows: 1, windowsDone: [], cues: [{ id: 0, start: 0, end: 1, text: "原文" }, { id: 1, start: 1, end: 2, text: "原文2" }], seq: 0, complete: false, notice: "" };
  global.fetch = async () => Response.json({ candidates: [{ finishReason: "SAFETY" }] });
  await auto.translatePending(blocked, "제목", true);
  assert.deepEqual(blocked.cues.map(c => c.ko), ["原文", "原文2"]);
  blocked.cues.push({ id: 2, start: 2, end: 3, text: "原文3" });
  global.fetch = async () => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(["하나", "둘"]) }] } }] });
  await auto.translatePending(blocked, "제목", true);
  assert.equal(blocked.cues[2].ko, "原文3");
});

test("한글·한자·이모지 이름의 영상을 보던 위치부터 2분씩 처리하고, 한도에 걸리면 멈췄다가 이어서 만든다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const files = load("lib/media-files.ts");
  const video = path.join(tempDir, "테스트 영상 中文 🎵.mp4");
  fs.writeFileSync(video, "video");
  const media = { id: "media-1", filePath: video, title: "테스트 영상", durationSec: 600 }; // 2분 구간 5개
  global.fetch = async (_url, options) => gemini(JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).lines);
  quotaLeft = 1; // 첫 번역만 되고 두 번째에서 한도
  assert.equal(auto.requestAutoSubtitles(media, 250), "queued");
  const paused = await waitFor(auto, media, ["paused", "failed"]);
  assert.equal(paused.status, "paused");
  assert.match(paused.notice, /한도/);
  // 250초 = 세 번째 구간(2)부터
  assert.match(calls.ffmpeg[0][calls.ffmpeg[0].indexOf("-ss") + 1], /^240$/);
  // 받아쓰기 입출력은 영문 이름의 임시 폴더, 작업이 끝나면 지운다
  for (const args of calls.whisper) assert.match(args[args.indexOf("-f") + 1], /^[\x20-\x7e]+$/);
  assert.equal(fs.existsSync(path.join(os.tmpdir(), "media-auto-subtitles", "media-1")), false);
  // 첫 구간 언어 감지 뒤에는 언어를 정해서 받아쓴다
  assert.equal(calls.whisper[0][calls.whisper[0].indexOf("-l") + 1], "auto");
  assert.equal(calls.whisper.at(-1)[calls.whisper.at(-1).indexOf("-l") + 1], "ja");
  const first = auto.autoSubtitleInfo(media, 0);
  assert.deepEqual(first.cues.map(c => [c.start, c.text]), [[241, "KO:w2-a"], [247, "KO:w2-b"]]);
  const windowsBefore = calls.whisper.length;

  quotaLeft = Infinity;
  assert.equal(auto.requestAutoSubtitles(media, 0), "queued");
  const done = await waitFor(auto, media, ["done", "failed"]);
  assert.equal(done.status, "done");
  // 이미 받아쓴 구간은 다시 받아쓰지 않는다 (총 5구간)
  assert.equal(calls.whisper.length, 5);
  assert.ok(windowsBefore >= 1);
  const all = auto.autoSubtitleInfo(media, 0).cues;
  assert.equal(all.length, 10);
  assert.ok(all.every(c => c.text.startsWith("KO:")));
  // 새로 바뀐 줄만 받아 가기 (after)
  assert.equal(auto.autoSubtitleInfo(media, first.lastSeq).cues.length, 8);
  // 결과 파일: 한국어 번역·일본어 원문 VTT (자막 목록에는 "자동 번역"·"자동 받아쓰기"로 표시)
  const subs = files.findSubtitleFiles(video).map(s => [s.lang, s.label]).sort();
  assert.deepEqual(subs, [["ja-auto", "일본어 (자동 받아쓰기)"], ["ko-auto", "한국어 (자동 번역)"]]);
  const vtt = fs.readFileSync(files.autoSubtitlePath(video, "ko"), "utf8");
  assert.match(vtt, /^WEBVTT/);
  assert.ok(vtt.indexOf("KO:w0-a") < vtt.indexOf("KO:w4-b"));
  // 다 만든 뒤 다시 요청하면 바로 done
  assert.equal(auto.requestAutoSubtitles(media, 0), "done");
  // 영상을 다시 받으면 시간이 안 맞으므로 자동 자막과 진행 파일을 지운다
  files.deleteDerivedFiles(video);
  assert.deepEqual(files.findSubtitleFiles(video), []);
  assert.equal(fs.existsSync(files.autoSubtitleStatePath(video)), false);
});

test("한국어 영상은 번역하지 않고 알린다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const video = path.join(tempDir, "korean.mp4");
  fs.writeFileSync(video, "video");
  const media = { id: "media-ko", filePath: video, title: "한국어", durationSec: 300 };
  language = "ko";
  let geminiCalls = 0;
  global.fetch = async () => { geminiCalls++; return gemini([]); };
  try {
    auto.requestAutoSubtitles(media, 0);
    const info = await waitFor(auto, media, ["done", "failed"]);
    assert.equal(info.status, "done");
    assert.match(info.notice, /한국어로 감지/);
    assert.equal(geminiCalls, 0);
    assert.deepEqual(info.cues, []);
  } finally { language = "ja"; }
});

test("첫 구간이 한국어로 잘못 감지되면 다른 구간을 확인하고 첫 구간도 일본어로 다시 받아쓴다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const video = path.join(tempDir, "wrong-detection.mp4"); fs.writeFileSync(video, "video");
  const media = { id: "wrong-detection", filePath: video, title: "일본어", durationSec: 240 };
  const before = calls.whisper.length;
  detectedLanguage = (window, specified) => specified === "auto" ? (window === 0 ? "ko" : "ja") : specified;
  global.fetch = async (_url, options) => gemini(JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).lines);
  try {
    auto.requestAutoSubtitles(media, 0);
    const info = await waitFor(auto, media, ["done", "failed", "paused"]);
    assert.equal(info.status, "done"); assert.equal(info.lang, "ja");
    assert.deepEqual(info.completedWindows, [0, 1]);
    const attempts = calls.whisper.slice(before).map(args => [Number(path.basename(args[args.indexOf("-f") + 1]).match(/w(\d+)/)[1]), args[args.indexOf("-l") + 1]]);
    assert.deepEqual(attempts, [[0, "auto"], [1, "auto"], [0, "ja"], [1, "ja"]]);
    assert.deepEqual(auto.autoSubtitleInfo(media, 0).cues.map(c => c.text), ["KO:w0-a", "KO:w0-b", "KO:w1-a", "KO:w1-b"]);
  } finally { detectedLanguage = undefined; }
});

test("한국어로 잘못 완료된 빈 결과는 일본어를 직접 선택해 다시 만들고 용어집은 보존한다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const video = path.join(tempDir, "old-korean-result.mp4"); fs.writeFileSync(video, "video");
  const media = { id: "old-korean-result", filePath: video, title: "일본어", durationSec: 120 };
  const stateFile = path.join(tempDir, "old-korean-result.auto-subtitles.json");
  fs.writeFileSync(stateFile, JSON.stringify({ version: 1, lang: "ko", windows: 1, windowsDone: [], cues: [], seq: 0, complete: true, notice: "한국어 영상이라 번역하지 않았습니다.", glossary: [{ source: "Name", target: "이름" }] }));
  const before = calls.whisper.length;
  detectedLanguage = (_window, specified) => specified === "auto" ? "ko" : specified;
  global.fetch = async (_url, options) => gemini(JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).lines);
  try {
    assert.equal(auto.requestAutoSubtitles(media, 0, undefined, "ja"), "queued");
    const info = await waitFor(auto, media, ["done", "failed", "paused"]);
    assert.equal(info.status, "done"); assert.equal(info.lang, "ja");
    assert.equal(calls.whisper[before][calls.whisper[before].indexOf("-l") + 1], "ja");
    assert.equal(auto.autoSubtitleInfo(media, 0).cues.length, 2);
    assert.deepEqual(JSON.parse(fs.readFileSync(stateFile, "utf8")).glossary, [{ source: "Name", target: "이름" }]);
  } finally { detectedLanguage = undefined; }
});

test("언어 판별이 불확실하면 완료 처리하지 않고 원문 언어 선택을 안내한다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const video = path.join(tempDir, "silent-language.mp4"); fs.writeFileSync(video, "video");
  const media = { id: "silent-language", filePath: video, title: "무음", durationSec: 60 };
  language = "ko"; silentWindows = new Set([0]);
  try {
    auto.requestAutoSubtitles(media, 0);
    const info = await waitFor(auto, media, ["done", "failed", "paused"]);
    assert.equal(info.status, "paused"); assert.equal(info.lang, null);
    assert.match(info.notice, /원문 언어를 선택/);
    assert.deepEqual(info.completedWindows, []);
  } finally { language = "ja"; silentWindows = new Set(); }
});

test("두 번째 구간이 무음이면 한국어라고 확정하지 않고 다시 시작할 수 있게 둔다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const video = path.join(tempDir, "silent-second-window.mp4"); fs.writeFileSync(video, "video");
  const media = { id: "silent-second-window", filePath: video, title: "무음", durationSec: 240 };
  language = "ko"; silentWindows = new Set([1]);
  try {
    auto.requestAutoSubtitles(media, 0);
    const info = await waitFor(auto, media, ["done", "failed", "paused"]);
    assert.equal(info.status, "paused"); assert.equal(info.lang, null);
    assert.match(info.notice, /원문 언어를 선택/);
    assert.deepEqual(info.completedWindows, []);
  } finally { language = "ja"; silentWindows = new Set(); }
});

test("이미 받아쓴 자막의 원문 언어 변경은 거부하고 기존 자막을 보존한다", () => {
  const auto = load("lib/auto-subtitles.ts");
  const video = path.join(tempDir, "preserve-language.mp4"); fs.writeFileSync(video, "video");
  const media = { id: "preserve-language", filePath: video, title: "기존", durationSec: 120 };
  const stateFile = path.join(tempDir, "preserve-language.auto-subtitles.json");
  const original = { version: 1, lang: "en", windows: 1, windowsDone: [0], cues: [{ id: 0, start: 1, end: 2, text: "hello", ko: "수동 수정", status: "manual", seq: 1 }], seq: 1, complete: true, notice: "" };
  fs.writeFileSync(stateFile, JSON.stringify(original));
  assert.throws(() => auto.requestAutoSubtitles(media, 0, undefined, "ja"), /기존 자막을 보존/);
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile, "utf8")), original);
  assert.throws(() => auto.requestAutoSubtitles(media, 0, undefined, "ja;bad"), /원문 언어/);
});

test("번역이 막히면 반으로 나눠 다시 보내고, 다 만든 뒤에는 번역 안 된 줄만 다시 번역한다", async () => {
  const auto = load("lib/auto-subtitles.ts");
  const files = load("lib/media-files.ts");
  const cue = (id, text, ko) => ({ id, start: id, end: id + 1, text, ...(ko === undefined ? {} : { ko }) });
  // 이미 번역을 시작한 상태에서 남은 50줄, 맨 앞 줄이 막히는 줄
  const state = { version: 1, lang: "ja", windows: 1, windowsDone: [0], cues: [cue(0, "最初", "처음")], seq: 1, complete: false, notice: "" };
  for (let i = 1; i <= 50; i++) state.cues.push(cue(i, i === 1 ? "BAD" : `行${i}`));
  const sent = [];
  global.fetch = async (_url, options) => {
    const lines = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).lines;
    sent.push(lines.length);
    return lines.includes("BAD") ? Response.json({ candidates: [{ finishReason: "PROHIBITED_CONTENT" }] }) : gemini(lines);
  };
  await auto.translatePending(state, "제목", true);
  // 50 → 25(막힘) → 13(막힘, 20줄 이하라 원문) + 12, 뒤 25는 그대로 번역
  assert.deepEqual(sent, [50, 25, 13, 12, 25]);
  assert.equal(state.cues.filter(c => c.ko === c.text).length, 13);
  assert.equal(state.cues.filter(c => c.ko?.startsWith("KO:")).length, 37);

  // 다 만든 영상: 원문 그대로인 줄과 가나가 남은 번역 줄만 다시 번역 (받아쓰기는 다시 안 함)
  const video = path.join(tempDir, "retry.mp4");
  fs.writeFileSync(video, "video");
  state.cues.push(cue(51, "あっ", "あっ 좋아"));
  state.complete = true;
  fs.writeFileSync(files.autoSubtitleStatePath(video), JSON.stringify(state));
  const media = { id: "media-retry", filePath: video, title: "다시", durationSec: 100 };
  assert.equal(auto.autoSubtitleInfo(media, 0).untranslated, 14);
  const whisperBefore = calls.whisper.length;
  sent.length = 0;
  global.fetch = async (_url, options) => {
    const lines = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).lines;
    sent.push(lines.length);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(lines.map((_, i) => `번역${i}`)) }] } }] });
  };
  assert.equal(auto.requestAutoSubtitles(media, 0), "queued");
  const done = await waitFor(auto, media, ["done", "failed"]);
  assert.equal(done.status, "done");
  assert.equal(done.untranslated, 0);
  assert.deepEqual(sent, [14]);
  assert.equal(calls.whisper.length, whisperBefore);
  // 다시 번역한 줄은 새 seq로 플레이어에 다시 전달된다
  assert.equal(auto.autoSubtitleInfo(media, 51).cues.length, 14);
  assert.equal(auto.requestAutoSubtitles(media, 0), "done");
});

test("고른 줄을 다시 번역한 결과를 저장하지 못하면 완료가 아니라 실패로 알린다", async t => {
  const auto = load("lib/auto-subtitles.ts");
  const files = load("lib/media-files.ts");
  const video = path.join(tempDir, "save-fail.mp4");
  fs.writeFileSync(video, "video");
  const statePath = files.autoSubtitleStatePath(video);
  fs.writeFileSync(statePath, JSON.stringify({ version: 1, lang: "ja", windows: 1, windowsDone: [0], cues: [{ id: 0, start: 0, end: 1, text: "最初", ko: "옛 번역", status: "done" }], seq: 1, complete: true, notice: "" }));
  global.fetch = async () => gemini(["새 번역"]);
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => { if (to === statePath) throw new Error("NAS 끊김"); return rename(from, to); });
  const media = { id: "media-save-fail", filePath: video, title: "저장 실패", durationSec: 60 };
  auto.requestAutoSubtitles(media, 0, [0]);
  const info = await waitFor(auto, media, ["done", "failed"]);
  assert.equal(info.status, "failed");
  assert.match(info.notice, /NAS 끊김/);
});
