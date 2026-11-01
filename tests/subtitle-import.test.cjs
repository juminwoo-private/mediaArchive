const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

const { parseSubtitleFile } = modules()("lib/subtitle-import.ts");
const bytes = text => Buffer.from(text, "utf8");
const sample = "1\r\n00:00:01,234 --> 00:00:03,500\r\n안녕하세요\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n다음 줄\r\n";

test("SRT 및 VTT 파일의 시간과 문자를 검증하고 SRT를 VTT로 변환한다", () => {
  const result = parseSubtitleFile("자막.srt", bytes(sample));
  assert.equal(result.count, 2);
  assert.match(result.vtt, /^WEBVTT\n\n00:00:01\.234 --> 00:00:03\.500\n안녕하세요/);
  assert.match(result.vtt, /00:00:04\.000 --> 00:00:06\.000\n다음 줄/);
  assert.deepEqual(parseSubtitleFile("자막.vtt", bytes(result.vtt)), result);
  assert.equal(parseSubtitleFile("자막.srt", Buffer.concat([Buffer.from([255, 254]), Buffer.from(sample, "utf16le")])).count, 2);
  assert.throws(() => parseSubtitleFile("bad.srt", bytes("1\n00:00:03,000 --> 00:00:01,000\n오류")), /시간/);
  assert.throws(() => parseSubtitleFile("bad.vtt", bytes(sample)), /WEBVTT/);
  assert.throws(() => parseSubtitleFile("bad.txt", bytes(sample)), /SRT 또는 VTT/);
  assert.throws(() => parseSubtitleFile("bad.srt", Buffer.alloc(2 * 1024 * 1024 + 1)), /2MB/);
});

test("자막 불러오기는 편집 권한을 확인하며 기존 번역을 보존하고 여러 파일을 별도로 저장한다", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitle-import-test-"));
  try {
    const video = path.join(dir, "영상.mp4"); fs.writeFileSync(video, "video");
    const existing = path.join(dir, "영상.ko-auto.vtt"); fs.writeFileSync(existing, "기존 번역");
    let user = { id: "owner" }, canEdit = true, visible = true, where;
    const route = modules({
      "@/lib/prisma": { prisma: { media: { findFirst: async query => { where = query.where; return visible ? { id: "video", filePath: video, userId: "owner" } : null; } } } },
      "@/lib/api-auth": {
        getSessionUser: async () => user, canEditMedia: () => canEdit,
        notFound: () => Response.json({}, { status: 404 }), unauthorized: () => Response.json({}, { status: 401 }), forbidden: () => Response.json({}, { status: 403 }),
      },
      "@/lib/media-visibility": { visibleMediaWhere: current => ({ visibleTo: current.id }) },
      "@/lib/media-files": { resolveMediaPath: value => value },
    })("app/api/media/[id]/subtitles/import/route.ts");
    const post = (name = "test.srt", content = sample) => {
      const body = new FormData(); body.append("file", new File([content], name));
      return route.POST(new Request("http://local", { method: "POST", body }), { params: Promise.resolve({ id: "video" }) });
    };
    user = null; assert.equal((await post()).status, 401);
    user = { id: "other" }; canEdit = false; assert.equal((await post()).status, 403);
    visible = false; assert.equal((await post()).status, 404);
    visible = true; user = { id: "owner" }; canEdit = true;
    assert.equal((await post("x.srt", "invalid")).status, 400);
    const first = await post(); assert.equal(first.status, 200);
    const info = await first.json(); assert.equal(info.lang, "und-import1"); assert.equal(info.count, 2);
    assert.deepEqual(where, { id: "video", AND: { visibleTo: "owner" } });
    assert.match(fs.readFileSync(path.join(dir, "영상.und-import1.vtt"), "utf8"), /안녕하세요/);
    const second = await post(); assert.equal((await second.json()).lang, "und-import2");
    assert.equal(fs.readFileSync(existing, "utf8"), "기존 번역");
    const { findSubtitleFiles } = modules()("lib/media-files.ts");
    const tracks = findSubtitleFiles(video);
    assert.equal(tracks.find(track => track.lang === "und-import1")?.label, "불러온 자막 1");
    assert.equal(tracks.find(track => track.lang === "und-import2")?.label, "불러온 자막 2");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
