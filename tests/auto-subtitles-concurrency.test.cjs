const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { modules } = require("./helpers.cjs");

const savedEnv = Object.fromEntries(["WHISPER_DIR", "GEMINI_API_KEY", "GEMINI_SUMMARY_MODEL"].map(key => [key, process.env[key]]));
const originalFetch = global.fetch;
const defer = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
const legacyQueue = defer();
global.__autoSubtitles = { jobs: new Map(), chain: legacyQueue.promise };
let folder, auto, events, transcriptionGate, translationGate, failTranslation;
let activeTranscriptions = 0, maxTranscriptions = 0, activeTranslations = 0, maxTranslations = 0;

function spawnFake(command, args) {
  const proc = new EventEmitter();
  proc.stderr = new EventEmitter();
  setImmediate(async () => {
    if (command.endsWith("ffmpeg.exe")) {
      const video = args[args.indexOf("-i") + 1];
      const id = path.basename(video, ".mp4");
      events.push(`transcribe:${id}`);
      activeTranscriptions++; maxTranscriptions = Math.max(maxTranscriptions, activeTranscriptions);
      if (transcriptionGate?.id === id) await transcriptionGate.promise;
      fs.writeFileSync(args.at(-1), "audio");
    } else {
      const output = args[args.indexOf("-of") + 1];
      const id = path.basename(path.dirname(output));
      fs.writeFileSync(`${output}.json`, JSON.stringify({ result: { language: "en" }, transcription: [
        { offsets: { from: 1000, to: 3000 }, text: id },
      ] }));
      activeTranscriptions--;
    }
    proc.emit("close", 0);
  });
  return proc;
}

const waitFor = async predicate => {
  for (let n = 0; n < 500; n++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out: ${events.join(", ")}`);
};

function media(id) {
  const filePath = path.join(folder, `${id}.mp4`);
  fs.writeFileSync(filePath, "video");
  return { id, filePath, title: id, durationSec: 60 };
}

test.before(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "subtitle-pipeline-test-"));
  const whisper = path.join(folder, "whisper");
  fs.mkdirSync(path.join(whisper, "bin", "Release"), { recursive: true });
  fs.mkdirSync(path.join(whisper, "models"), { recursive: true });
  fs.writeFileSync(path.join(whisper, "bin", "Release", "whisper-cli.exe"), "");
  fs.writeFileSync(path.join(whisper, "models", "ggml-large-v3-turbo-q8_0.bin"), "");
  Object.assign(process.env, { WHISPER_DIR: whisper, GEMINI_API_KEY: "test", GEMINI_SUMMARY_MODEL: "gemini-3.5-flash-lite" });
  global.fetch = async (_url, init) => {
    const payload = JSON.parse(init.body);
    const lines = JSON.parse(payload.contents[0].parts[0].text).lines;
    const id = lines[0];
    events.push(`translate:${id}`);
    activeTranslations++; maxTranslations = Math.max(maxTranslations, activeTranslations);
    try {
      if (translationGate?.id === id) await translationGate.promise;
      if (failTranslation === id) throw new Error("fixture failure");
      return Response.json({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(lines.map(line => `번역:${line}`)) }] } }],
      });
    } finally { activeTranslations--; }
  };
  auto = modules({
    child_process: { spawn: spawnFake },
    "@/lib/downloader": { findFfmpeg: () => "C:/fake/ffmpeg.exe" },
    "@/lib/discovery-quota": {
      DiscoveryQuotaError: class extends Error {},
      reserveDiscoveryQuota: async () => {},
      blockDiscoveryQuota: async () => {},
    },
  })("lib/auto-subtitles.ts");
});

test.beforeEach(() => {
  events = []; transcriptionGate = undefined; translationGate = undefined; failTranslation = undefined;
  activeTranscriptions = 0; maxTranscriptions = 0; activeTranslations = 0; maxTranslations = 0;
});
test.after(() => {
  global.fetch = originalFetch;
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  fs.rmSync(folder, { recursive: true, force: true });
});

test("개발 서버에서 이전 직렬 작업이 끝나기 전에는 새 작업을 시작하지 않는다", async () => {
  const next = media("legacy-next");
  try {
    auto.requestAutoSubtitles(next, 0);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(auto.autoSubtitleInfo(next).status, "queued");
    assert.deepEqual(events, []);
    legacyQueue.release();
    await waitFor(() => auto.autoSubtitleInfo(next).status === "done");
    assert.deepEqual(events, [`transcribe:${next.id}`, `translate:${next.id}`]);
  } finally { legacyQueue.release(); }
});

test("다른 영상이 번역을 기다리는 동안 받아쓰고, 취소한 대기를 건너뛰고 이어서 만든다", async () => {
  const first = media("parallel-first"), second = media("parallel-second"), third = media("parallel-third");
  translationGate = { id: first.id, ...defer() };
  try {
    assert.equal(auto.requestAutoSubtitles(first, 0), "queued");
    assert.equal(auto.requestAutoSubtitles(second, 0), "queued");
    assert.equal(auto.requestAutoSubtitles(third, 0), "queued");
    await waitFor(() => auto.autoSubtitleInfo(second).stage === "waiting-translation");
    assert.equal(auto.autoSubtitleInfo(first).stage, "translating");
    assert.equal(auto.autoSubtitleInfo(third).status, "queued");
    assert.deepEqual(events, [`transcribe:${first.id}`, `translate:${first.id}`, `transcribe:${second.id}`]);
    assert.deepEqual(auto.autoSubtitleInfo(second).completedWindows, [0]);
    assert.equal(fs.existsSync(path.join(folder, `${second.id}.auto-subtitles.json`)), true);
    assert.equal(maxTranscriptions, 1);

    assert.equal(auto.cancelAutoSubtitles(second.id), true);
    assert.equal(auto.autoSubtitleInfo(second).cancelling, true);
    assert.equal(auto.cancelAutoSubtitles(third.id), true);
    assert.equal(auto.autoSubtitleInfo(third).status, "paused");
    assert.equal(auto.requestAutoSubtitles(third, 0), "queued");
    translationGate.release();
    await waitFor(() => auto.autoSubtitleInfo(first).status === "done" && auto.autoSubtitleInfo(second).status === "paused" && auto.autoSubtitleInfo(third).status === "done");
    assert.equal(auto.autoSubtitleInfo(second).cancelling, false);
    assert.equal(events.filter(value => value === `translate:${second.id}`).length, 0);
    assert.equal(events.filter(value => value === `transcribe:${third.id}`).length, 1);
    assert.equal(maxTranslations, 1);

    assert.equal(auto.requestAutoSubtitles(second, 0), "queued");
    await waitFor(() => auto.autoSubtitleInfo(second).status === "done");
    assert.equal(events.filter(value => value === `transcribe:${second.id}`).length, 1);
    assert.equal(auto.autoSubtitleInfo(second).cues[0].text, `번역:${second.id}`);
  } finally { translationGate.release(); }
});

test("받아쓰기 대기 중 멈추면 해당 영상의 받아쓰기를 실행하지 않는다", async () => {
  const first = media("gpu-first"), second = media("gpu-second");
  transcriptionGate = { id: first.id, ...defer() };
  try {
    auto.requestAutoSubtitles(first, 0); auto.requestAutoSubtitles(second, 0);
    await waitFor(() => auto.autoSubtitleInfo(second).stage === "waiting-transcription" && events.includes(`transcribe:${first.id}`));
    assert.equal(auto.cancelAutoSubtitles(second.id), true);
    transcriptionGate.release();
    await waitFor(() => auto.autoSubtitleInfo(first).status === "done" && auto.autoSubtitleInfo(second).status === "paused");
    assert.equal(events.includes(`transcribe:${second.id}`), false);
    assert.equal(maxTranscriptions, 1);
    auto.requestAutoSubtitles(second, 0);
    await waitFor(() => auto.autoSubtitleInfo(second).status === "done");
    assert.equal(events.filter(value => value === `transcribe:${second.id}`).length, 1);
  } finally { transcriptionGate.release(); }
});

test("선택한 줄의 재번역을 기다리다 멈추면 수동 수정한 자막을 복구한다", async () => {
  const first = media("retry-blocker"), second = media("retry-selected");
  fs.writeFileSync(path.join(folder, `${second.id}.auto-subtitles.json`), JSON.stringify({
    version: 1, lang: "en", windows: 2, windowsDone: [0], seq: 1, complete: false, notice: "",
    cues: [{ id: 0, start: 1, end: 2, text: "selected", ko: "직접 수정", status: "manual", seq: 1 }],
  }));
  translationGate = { id: first.id, ...defer() };
  try {
    auto.requestAutoSubtitles(first, 0);
    await waitFor(() => auto.autoSubtitleInfo(first).stage === "translating");
    auto.requestAutoSubtitles(second, 0, [0]);
    await waitFor(() => auto.autoSubtitleInfo(second).stage === "waiting-translation");
    auto.cancelAutoSubtitles(second.id);
    translationGate.release();
    await waitFor(() => auto.autoSubtitleInfo(second).status === "paused" && auto.autoSubtitleInfo(first).status === "done");
    const cue = auto.transcriptState(second).cues[0];
    assert.equal(cue.ko, "직접 수정");
    assert.equal(cue.status, "manual");
    assert.equal(events.includes("translate:selected"), false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, `${second.id}.auto-subtitles.json`), "utf8")).cues[0].ko, "직접 수정");
  } finally { translationGate.release(); }
});

test("한 영상의 번역 오류가 다른 영상의 작업을 막지 않는다", async () => {
  const first = media("failure-first"), second = media("failure-second");
  failTranslation = first.id;
  auto.requestAutoSubtitles(first, 0); auto.requestAutoSubtitles(second, 0);
  await waitFor(() => auto.autoSubtitleInfo(first).status === "failed" && auto.autoSubtitleInfo(second).status === "done");
  assert.match(auto.autoSubtitleInfo(first).notice, /fixture failure/);
  assert.equal(auto.autoSubtitleInfo(second).cues[0].text, `번역:${second.id}`);
  assert.equal(maxTranscriptions, 1);
  assert.equal(maxTranslations, 1);
});

test("같은 자막 파일을 공유하는 영상은 동시에 저장하지 않는다", async () => {
  const first = media("same-file"), otherPath = path.join(folder, "same-file.mkv");
  fs.writeFileSync(otherPath, "other video");
  const second = { ...first, id: "same-file-alias", filePath: otherPath };
  translationGate = { id: first.id, ...defer() };
  try {
    auto.requestAutoSubtitles(first, 0);
    await waitFor(() => auto.autoSubtitleInfo(first).stage === "translating");
    assert.throws(() => auto.requestAutoSubtitles(second, 0), /같은 자막 저장 파일/);
    translationGate.release();
    await waitFor(() => auto.autoSubtitleInfo(first).status === "done");
    assert.equal(auto.requestAutoSubtitles(second, 0), "done");
  } finally { translationGate.release(); }
});
