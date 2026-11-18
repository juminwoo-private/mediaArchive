/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function load(relative) {
  const filename = path.resolve(__dirname, "..", relative);
  const mod = new Module(filename, module);
  mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  return mod.exports;
}
const { buildHomeFeed } = load("lib/home-feed.ts");
const { formatMediaDate, formatStampDate, displayTitle, stickerTone } = load("lib/format-media.ts");
const media = (id, name = "인물") => ({ id, person: { name }, thumbnailPath: `/media/${id}.webp`, viewCount: 3 });

test("추천·신규·추가 탐색 구역은 같은 영상을 반복하지 않고 최근 순서를 유지한다", () => {
  const list = Array.from({ length: 30 }, (_, i) => media(String(i)));
  const feed = buildHomeFeed(list, new Set(), new Map(), false);
  assert.ok(feed.featuredId);
  assert.ok(feed.featuredReason);
  const latest = feed.rows.find(row => row.kind === "latest");
  assert.deepEqual(latest.ids, list.filter(m => m.id !== feed.featuredId).slice(0, 12).map(m => m.id));
  const allIds = [feed.featuredId, ...feed.rows.flatMap(row => row.ids)];
  assert.equal(new Set(allIds).size, allIds.length);
});

test("즐겨찾기한 인물의 미시청 영상에 실제 추천 이유를 붙인다", () => {
  const list = [media("favorite", "아이유"), media("new", "아이유"), media("other", "잇지")];
  const feed = buildHomeFeed(list, new Set(["favorite"]), new Map(), true);
  assert.equal(feed.featuredId, "new");
  assert.equal(feed.featuredReason, "즐겨찾기한 아이유의 다른 영상");
  assert.deepEqual(feed.rows.find(row => row.kind === "favorites").ids, ["favorite"]);
});

test("작은 컬렉션·빈 컬렉션·썸네일 없는 영상도 비어 있는 추천을 만들지 않는다", () => {
  const empty = buildHomeFeed([], new Set(), new Map(), false);
  assert.deepEqual(empty, { featuredId: null, featuredReason: null, rows: [] });
  const one = buildHomeFeed([media("one")], new Set(), new Map(), false);
  assert.equal(one.featuredId, "one");
  assert.deepEqual(one.rows, []);
  const noThumb = buildHomeFeed([{ ...media("video"), thumbnailPath: null }], new Set(), new Map(), false);
  assert.equal(noThumb.featuredId, null);
  assert.deepEqual(noThumb.rows[0].ids, ["video"]);
});

test("잘못된 촬영일은 숨기고 정상 촬영일·추가일은 표시한다", () => {
  assert.equal(formatMediaDate("1111-01-01"), "");
  assert.equal(formatMediaDate("not-a-date"), "");
  assert.equal(formatMediaDate(null), "");
  assert.equal(formatMediaDate("2999-01-01"), "");
  assert.ok(formatMediaDate("2025-07-04T12:00:00+09:00").includes("2025"));
});

test("포토카드 날짜 도장은 YY.MM.DD로 쓰고 잘못된 날짜는 비운다", () => {
  assert.equal(formatStampDate(new Date(2026, 7, 9)), "26.08.09");
  assert.equal(formatStampDate(new Date(2000, 0, 1)), "00.01.01");
  assert.equal(formatStampDate("1111-01-01"), "");
  assert.equal(formatStampDate(null), "");
});

test("태그 스티커 색은 1~6 중 하나이고 같은 태그는 늘 같은 색이다", () => {
  const names = ["가수", "직캠", "치어리더", "배우", "잇지", "아일릿", "ITZY", "itzy "];
  for (const name of names) {
    const tone = stickerTone(name);
    assert.ok(tone >= 1 && tone <= 6, `${name}: ${tone}`);
    assert.equal(stickerTone(name), tone);
  }
  assert.equal(stickerTone("ITZY"), stickerTone("itzy "));
  assert.ok(new Set(names.map(stickerTone)).size > 1, "여러 색으로 나뉜다");
});

test("목록 제목은 끝의 해시태그만 정리하고 원문이나 제목 안의 의미는 유지한다", () => {
  assert.equal(displayTitle("[4K] ITZY 무대 #예지 #잇지"), "ITZY 무대");
  assert.equal(displayTitle("의상 이슈 #채령 대응하는 무대"), "의상 이슈 #채령 대응하는 무대");
  assert.equal(displayTitle("#예지"), "#예지");
  assert.equal(displayTitle("【MV】 River"), "River");
});
