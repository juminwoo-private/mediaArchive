const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("한국어 자막을 시간순 SRT로 내보내고 빈 줄과 유효하지 않은 시간을 제외한다", () => {
  const { translatedCuesToSrt } = modules()("lib/subtitle-export.ts");
  const srt = translatedCuesToSrt([
    { start: 90.5, end: 92, ko: "두 번째\n줄" },
    { start: 1.234, end: 3.45, ko: "첫 번째" },
    { start: 3, end: 4, ko: "" },
    { start: 3, end: 2, ko: "잘못된 시간" },
    { start: 86401, end: 86402, ko: "긴 영상" },
  ]);
  assert.equal(srt, "1\r\n00:00:01,234 --> 00:00:03,450\r\n첫 번째\r\n\r\n2\r\n00:01:30,500 --> 00:01:32,000\r\n두 번째\r\n줄\r\n\r\n3\r\n24:00:01,000 --> 24:00:02,000\r\n긴 영상\r\n");
  assert.equal(translatedCuesToSrt([{ start: 1, end: 2, ko: " " }]), null);
});

test("내보내기는 영상 공개 권한을 적용하고 현재 자막을 안전한 파일명으로 반환한다", async () => {
  let visible = true, cues = [{ start: 2, end: 4, ko: "안녕하세요" }], where;
  const route = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async query => { where = query.where; return visible ? { id: "video", title: "일본/영상", filePath: "a.mp4" } : null; } } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "reader" }), notFound: message => Response.json({ error: message }, { status: 404 }) },
    "@/lib/media-visibility": { visibleMediaWhere: user => ({ visibleTo: user.id }) },
    "@/lib/auto-subtitles": { loadAutoSubtitleState: async () => ({ cues }) },
  })("app/api/media/[id]/auto-subtitles/export/route.ts");
  const get = () => route.GET(new Request("http://local"), { params: Promise.resolve({ id: "video" }) });
  const result = await get();
  assert.equal(result.status, 200);
  assert.deepEqual(where, { id: "video", AND: { visibleTo: "reader" } });
  assert.match(result.headers.get("content-disposition"), /filename\*=UTF-8''%EC%9D%BC%EB%B3%B8%20%EC%98%81%EC%83%81.ko.srt/);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.match(await result.text(), /00:00:02,000 --> 00:00:04,000\r\n안녕하세요/);
  cues = [];
  assert.equal((await get()).status, 404);
  visible = false;
  assert.equal((await get()).status, 404);
});
