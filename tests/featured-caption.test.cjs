const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");
const { featuredCaption } = modules()("lib/featured-caption.ts");

test("대표 카드에 명시한 곡과 무대를 우선하고, 확인 가능한 공연 제목을 분리한다", () => {
  assert.deepEqual(featuredCaption("라이브 모음", "메모\n곡명: More\n행사명：위버스콘"), { title: "More", stage: "위버스콘" });
  assert.deepEqual(featuredCaption("아일릿 ILLIT 'Its Me' 2026 위버스콘 페스티벌"), { title: "Its Me", stage: "2026 위버스콘 페스티벌" });
  assert.deepEqual(featuredCaption("ILLIT 'You're Under Arrest' Official MV"), { title: "You're Under Arrest", stage: "Official MV" });
});

test("복수 곡이나 인터뷰 등 모호한 제목은 등록한 그대로 노출한다", () => {
  for (const title of ["More", "인터뷰 ‘오늘의 한마디’", "ILLIT 'More' + 'Pop' 직캠", "[4K] 단체 사진 #무대"]) {
    assert.deepEqual(featuredCaption(title), { title, stage: "" });
  }
});
