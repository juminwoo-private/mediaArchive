const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

test("저장된 시간 가사를 시간 조정과 추정 표시를 유지해 내보낸다", async () => {
  let visible = true, where;
  const media = {
    id: "video", title: "테스트 영상", durationSec: 12, lyricsOffsetMs: 1000,
    lyrics: "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<c.estimated>첫 가사</c>\n\n00:00:05.000 --> 00:00:07.000\n다음 가사",
  };
  const route = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async query => { where = query.where; return visible ? media : null; } } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "reader" }), notFound: message => Response.json({ error: message }, { status: 404 }) },
    "@/lib/media-visibility": { visibleMediaWhere: user => ({ visibleTo: user.id }) },
  })("app/api/media/[id]/lyrics/export/route.ts");
  const get = () => route.GET(new Request("http://local"), { params: Promise.resolve({ id: "video" }) });
  const result = await get();
  assert.equal(result.status, 200);
  assert.deepEqual(where, { id: "video", AND: { visibleTo: "reader" } });
  assert.match(result.headers.get("content-disposition"), /filename\*=UTF-8''%ED%85%8C%EC%8A%A4%ED%8A%B8%20%EC%98%81%EC%83%81.lyrics.vtt/);
  const text = await result.text();
  assert.match(text, /00:00:02.000 --> 00:00:04.000\n<c.estimated>첫 가사<\/c>/);
  assert.match(text, /00:00:06.000 --> 00:00:08.000\n다음 가사/);
  media.lyrics = "시간 없는 가사";
  assert.equal((await get()).status, 404);
  visible = false;
  assert.equal((await get()).status, 404);
});

test("가사 내보내기는 저장된 싱크에서만 사용 가능하며 저장하지 않은 변경을 안내한다", () => {
  const Empty = () => null;
  const LyricsPanel = modules({
    "next/link": { __esModule: true, default: Empty },
    "@/components/Icon": { __esModule: true, default: Empty },
    "@/components/LyricsSyncTools": { __esModule: true, default: Empty },
    "@/components/LyricsAutoSync": { __esModule: true, default: Empty },
    "@/components/Toast": { useToast: () => () => {} },
  })("components/LyricsPanel.tsx").default;
  const props = { mediaId: "video", lyrics: { text: "가사", cues: [{ start: 1, text: "가사" }] }, activeIndex: -1, offsetMs: 0, savedOffsetMs: 0, canEdit: true, title: "영상", dirty: false };
  const saved = renderToStaticMarkup(React.createElement(LyricsPanel, props));
  assert.match(saved, /href="\/api\/media\/video\/lyrics\/export"/);
  const dirty = renderToStaticMarkup(React.createElement(LyricsPanel, { ...props, dirty: true }));
  assert.doesNotMatch(dirty, /href="\/api\/media\/video\/lyrics\/export"/);
  assert.match(dirty, /먼저 저장해 주세요/);
  const offset = renderToStaticMarkup(React.createElement(LyricsPanel, { ...props, offsetMs: 500 }));
  assert.doesNotMatch(offset, /href="\/api\/media\/video\/lyrics\/export"/);
});
