/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const ts = require("typescript");
const { PrismaClient } = require("@prisma/client");
const root = path.resolve(__dirname, "..");

function load(filename, stubs = {}) {
  const file = path.join(root, filename);
  const mod = new Module(file, module);
  mod.paths = module.paths;
  mod.require = request => Object.hasOwn(stubs, request) ? stubs[request] : require(request);
  mod._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  return mod.exports;
}
const { parseLyrics, activeLyricIndex, lyricsToVtt, validateLyricsInput, MAX_LYRICS_LENGTH } = load("lib/lyrics.ts");

test("일반 가사는 줄바꿈을 유지하고 시간표시 없는 전체 가사로 읽는다", () => {
  assert.deepEqual(parseLyrics("\uFEFF가사 A\r\n가사 B"), { format: "plain", text: "가사 A\n가사 B", cues: [] });
  assert.equal(parseLyrics("").text, "");
});

test("LRC는 소수 시간·반복·번역·간주를 읽고 재생 순서로 정렬한다", () => {
  const result = parseLyrics("[ti:테스트]\n[00:20.125][00:40.00]반복\n[00:01.5]가사 A\n[00:01.50]번역 A\n[00:30.00]");
  assert.equal(result.format, "lrc");
  assert.deepEqual(result.cues, [
    { start: 1.5, text: "가사 A\n번역 A" }, { start: 20.125, text: "반복" }, { start: 30, text: "" }, { start: 40, text: "반복" },
  ]);
  assert.equal(parseLyrics("[offset:500]\n[00:01.00]가사").cues[0].start, 0.5);
});

test("VTT는 식별자·설정·메모·스타일을 처리하고 자막 마크업을 텍스트로 바꾼다", () => {
  const result = parseLyrics("WEBVTT\n\nNOTE 메모\n무시\n\nSTYLE\n::cue { color: white; }\n\ncue-a\n00:00:01.000 --> 00:00:03.500 align:center\n<v singer><b>가사</b> &amp; &#54620;&#xAE00;</v>\n둘째 줄\n\n00:01:02.000 --> 00:01:04.000\n다음");
  assert.deepEqual(result.cues, [{ start: 1, end: 3.5, text: "가사 & 한글\n둘째 줄" }, { start: 62, end: 64, text: "다음" }]);
});

test("잘못된 시간·너무 긴 가사·잘못된 offset은 저장 전에 거절한다", () => {
  for (const value of ["[00:75.00]오류", "[00:01.00]정상\n[00:99.00]오류", "[00:01.00]정상\n시간 없는 줄", "WEBVTT\n\n00:00:04.000 --> 00:00:03.000\n오류", "WEBVTT\n\n", "[00:01.00]"]) assert.throws(() => parseLyrics(value));
  assert.throws(() => parseLyrics("a".repeat(MAX_LYRICS_LENGTH + 1)));
  for (const value of [NaN, Infinity, 0.1, "500", null, 3600001]) assert.ok(validateLyricsInput(undefined, value));
  assert.ok(validateLyricsInput(123, 0));
  assert.equal(validateLyricsInput(null, -500), null);
  assert.equal(validateLyricsInput(undefined, undefined), null);
});

test("탐색·이어보기·양수와 음수 싱크 및 VTT의 빈 구간에서 현재 줄이 정확하다", () => {
  const cues = parseLyrics("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nA\n\n00:00:05.000 --> 00:00:08.000\nB").cues;
  assert.equal(activeLyricIndex(cues, 0, 0), -1);
  assert.equal(activeLyricIndex(cues, 1, 0), 0);
  assert.equal(activeLyricIndex(cues, 3, 0), -1);
  assert.equal(activeLyricIndex(cues, 7, 0), 1);
  assert.equal(activeLyricIndex(cues, 2, 2000), -1);
  assert.equal(activeLyricIndex(cues, 3, 2000), 0);
  assert.equal(activeLyricIndex(cues, 4.5, -500), 1);
  assert.equal(activeLyricIndex(cues, 8, 0), -1);
});

test("전체화면용 VTT는 싱크를 반영하고 음수 시간을 보정하며 텍스트를 이스케이프한다", () => {
  const cues = [{ start: 1, text: "<가사>&" }, { start: 3, text: "" }, { start: 5, text: "마지막" }];
  const vtt = lyricsToVtt(cues, -2000, 10);
  assert.match(vtt, /00:00:00\.000 --> 00:00:01\.000\n&lt;가사&gt;&amp;/);
  assert.match(vtt, /00:00:03\.000 --> 00:00:10\.000\n마지막/);
  assert.equal(parseLyrics(vtt).cues.length, 2);
  assert.equal(parseLyrics(lyricsToVtt(cues, 1000, 10)).cues[0].start, 2);
});

test("기존 포터블 DB에 가사 컬럼을 추가해도 기존 데이터가 유지되고 재실행이 안전하다", async () => {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tempRoot, "media-lyrics-schema-"));
  const db = new PrismaClient({ datasources: { db: { url: `file:${path.join(dir, "legacy.db").replaceAll("\\", "/")}` } } });
  try {
    await db.$executeRawUnsafe('CREATE TABLE "Media" ("id" TEXT PRIMARY KEY, "title" TEXT NOT NULL, "isHidden" BOOLEAN NOT NULL DEFAULT false)');
    await db.$executeRawUnsafe('INSERT INTO "Media" (id, title, isHidden) VALUES (?, ?, ?)', "existing", "기존 영상", true);
    const schema = () => load("lib/media-schema.ts", { "@/lib/prisma": { prisma: db } });
    const ensure = schema().ensureMediaVisibilitySchema;
    await Promise.all([ensure(), ensure()]);
    assert.deepEqual(await db.$queryRawUnsafe('SELECT * FROM "Media"'), [{ id: "existing", title: "기존 영상", isHidden: true, lyrics: null, lyricsOffsetMs: 0, deletedAt: null }]);
    await db.$executeRawUnsafe('UPDATE "Media" SET lyrics = ?, lyricsOffsetMs = ? WHERE id = ?', "가사", 500, "existing");
    await schema().ensureMediaVisibilitySchema();
    const [row] = await db.$queryRawUnsafe('SELECT * FROM "Media"');
    assert.equal(row.lyrics, "가사");
    assert.equal(row.lyricsOffsetMs, 500);
    assert.equal(row.isHidden, true);
  } finally {
    await db.$disconnect();
    assert.equal(path.dirname(dir), tempRoot);
    assert.ok(path.basename(dir).startsWith("media-lyrics-schema-"));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test("겹치는 시간 가사도 다음 줄에서 끝나며 현재 가사 한 구간만 영상에 표시한다", () => {
  const source = parseLyrics("WEBVTT\n\n00:00:01.000 --> 00:00:09.000\n첫 줄\n\n00:00:03.000 --> 00:00:05.000\n둘째 줄\n\n00:00:06.000 --> 00:00:08.000\n셋째 줄");
  for (const offset of [-1000, 0, 1500]) {
    const displayed = parseLyrics(lyricsToVtt(source.cues, offset, 12)).cues;
    for (let time = 0; time <= 12; time += .25) {
      const active = displayed.filter(cue => cue.start <= time && time < cue.end);
      assert.ok(active.length <= 1, `겹친 가사: ${time}`);
      const index = activeLyricIndex(source.cues, time, offset);
      assert.equal(active[0]?.text, index < 0 ? undefined : source.cues[index].text);
    }
  }
  assert.deepEqual(parseLyrics(lyricsToVtt([{ start: 1, end: 8, text: "이전" }, { start: 1, end: 3, text: "현재" }], 0, 10)).cues, [{ start: 1, end: 3, text: "현재" }]);
});
