const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");
let folder, db, load;
const owner = { id: "owner", role: "USER", username: "owner" };
const originalFetch = global.fetch;
const savedEnv = Object.fromEntries(["WHISPER_DIR", "GEMINI_API_KEY"].map(key => [key, process.env[key]]));
test.before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-transcript-"));
  db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  await db.user.create({ data: { ...owner, password: "test" } });
  for (const [id, isHidden] of [["visible", false], ["hidden", true]]) {
    const filePath = path.join(folder, id + ".mp4"); fs.writeFileSync(filePath, "video");
    await db.media.create({ data: { id, title: id, type: "VIDEO", filePath, userId: owner.id, isHidden } });
    fs.writeFileSync(path.join(folder, id + ".auto-subtitles.json"), JSON.stringify({ version: 1, lang: "ja", windows: 1, windowsDone: [0], cues: [{ id: 0, start: 12, end: 15, text: "original phrase", ko: "번역 문장", seq: 1 }], seq: 1, complete: true, notice: "" }));
  }
  load = modules({ "@/lib/prisma": { prisma: db }, "@/lib/discovery-quota": { reserveDiscoveryQuota: async () => {}, blockDiscoveryQuota: async () => {}, DiscoveryQuotaError: class extends Error {} } });
});
test.after(async () => {
  global.fetch = originalFetch; await db.$disconnect(); fs.rmSync(folder, { recursive: true, force: true });
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});

test("자막 검색은 원문·번역과 시각을 반환하며 비공개·휴지통을 배제하고 수정 내용을 반영한다", async () => {
  const search = load("lib/subtitle-search.ts");
  let result = await search.searchSubtitles("번역", null);
  assert.equal(result.total, 1); assert.equal(result.results[0].startSec, 12);
  assert.equal((await search.searchSubtitles("original", { ...owner, secretMode: true })).total, 2);
  const media = await db.media.findUnique({ where: { id: "visible" } });
  const auto = load("lib/auto-subtitles.ts");
  auto.editTranscript(media, { cue: { id: 0, ko: "수정한 대사", start: 13, end: 16 }, glossary: [{ source: "Karina", target: "카리나" }] });
  result = await search.searchSubtitles("수정한", null);
  assert.equal(result.total, 1); assert.equal(result.results[0].startSec, 13);
  assert.equal((await search.searchSubtitles("번역", null)).total, 0);
  assert.equal(auto.transcriptState(media).cues[0].status, "manual");
  await db.media.update({ where: { id: "visible" }, data: { deletedAt: new Date() } });
  assert.equal((await search.searchSubtitles("수정한", null)).total, 0);
  await assert.rejects(search.searchSubtitles("x", null), /2~120/);
});

test("번역 응답이 도착해도 그동안 수동으로 고친 자막은 보존하고 용어집을 함께 보낸다", async t => {
  const previousKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  process.env.GEMINI_API_KEY = "fixture-key";
  const auto = load("lib/auto-subtitles.ts");
  const cue = { id: 0, start: 0, end: 2, text: "Karina" };
  const state = { version: 1, lang: "en", windows: 1, windowsDone: [0], cues: [cue], seq: 1, complete: true, notice: "", glossary: [{ source: "Karina", target: "카리나" }] };
  t.mock.method(global, "fetch", async (_url, init) => {
    assert.equal(init.headers["x-goog-api-key"], "fixture-key");
    const data = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text);
    assert.equal(data.glossary[0].target, "카리나");
    cue.ko = "직접 수정"; cue.status = "manual";
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(["자동 응답"]) }] } }] });
  });
  await auto.translatePending(state, "test", true);
  assert.equal(cue.ko, "직접 수정");
});

test("선택 재번역은 미완성 영상에서도 선택 줄만 처리하고 실패하면 기존 수정을 보존한다", async () => {
  const whisperDir = path.join(folder, "whisper");
  fs.mkdirSync(path.join(whisperDir, "bin/Release"), { recursive: true });
  fs.mkdirSync(path.join(whisperDir, "models"), { recursive: true });
  fs.writeFileSync(path.join(whisperDir, "bin/Release/whisper-cli.exe"), "not executable");
  fs.writeFileSync(path.join(whisperDir, "models/ggml-large-v3-turbo-q8_0.bin"), "fixture");
  process.env.WHISPER_DIR = whisperDir; process.env.GEMINI_API_KEY = "fixture-key";
  const auto = modules({ "@/lib/downloader": { findFfmpeg: () => "must-not-execute" }, "@/lib/discovery-quota": { reserveDiscoveryQuota: async () => {}, blockDiscoveryQuota: async () => {}, DiscoveryQuotaError: class extends Error {} } })("lib/auto-subtitles.ts");
  const media = { id: "selected-only", title: "fixture", filePath: path.join(folder, "selected.mp4"), durationSec: 180 };
  fs.writeFileSync(media.filePath, "fixture");
  fs.writeFileSync(path.join(folder, "selected.auto-subtitles.json"), JSON.stringify({ version: 1, lang: "en", windows: 2, windowsDone: [0], cues: [{ id: 0, start: 1, end: 2, text: "selected", ko: "기존 수정", status: "manual", seq: 1 }, { id: 1, start: 3, end: 4, text: "untouched" }], seq: 1, complete: false, notice: "" }));
  let calls = 0;
  global.fetch = async (_url, init) => {
    calls++;
    assert.deepEqual(JSON.parse(JSON.parse(init.body).contents[0].parts[0].text).lines, ["selected"]);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '["새 번역"]' }] } }] });
  };
  const finish = async () => {
    for (let i = 0; i < 100 && ["queued", "running"].includes(auto.autoSubtitleInfo(media).status); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(auto.autoSubtitleInfo(media).status, "paused");
  };
  auto.requestAutoSubtitles(media, 0, [0]); await finish();
  assert.equal(calls, 1); assert.equal(auto.transcriptState(media).cues[0].ko, "새 번역");
  assert.equal(auto.transcriptState(media).cues[1].ko, undefined);
  assert.deepEqual(auto.transcriptState(media).windowsDone, [0]);
  auto.editTranscript(media, { cue: { id: 0, ko: "중요한 수동 수정" } });
  global.fetch = async () => new Response("quota", { status: 429 });
  auto.requestAutoSubtitles(media, 0, [0]); await finish();
  assert.equal(auto.transcriptState(media).cues[0].ko, "중요한 수동 수정");
  assert.equal(auto.transcriptState(media).cues[0].status, "manual");
  global.fetch = async () => Response.json({ candidates: [{ finishReason: "SAFETY" }] });
  auto.requestAutoSubtitles(media, 0, [0]); await finish();
  assert.equal(auto.transcriptState(media).cues[0].ko, "중요한 수동 수정");
});
