const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");
const { featuredCaption, featuredTitleParts } = modules()("lib/featured-caption.ts");

test("대표 카드에 명시한 곡과 무대를 우선하고, 확인 가능한 공연 제목을 분리한다", () => {
  assert.deepEqual(featuredCaption("라이브 모음", "메모\n곡명: More\n행사명：위버스콘"), { title: "More", stage: "위버스콘" });
  assert.deepEqual(featuredCaption("아일릿 ILLIT 'Its Me' 2026 위버스콘 페스티벌"), { title: "Its Me", stage: "2026 위버스콘 페스티벌" });
  assert.deepEqual(featuredCaption("ILLIT 'You're Under Arrest' Official MV"), { title: "You're Under Arrest", stage: "Official MV" });
  assert.deepEqual(featuredCaption("A2O LITE 'NEON' Official Video"), { title: "NEON", stage: "Official Video" });
});

test("복수 곡이나 인터뷰 등 모호한 제목은 등록한 그대로 노출한다", () => {
  for (const title of ["More", "인터뷰 ‘오늘의 한마디’", "ILLIT 'More' + 'Pop' 직캠", "[4K] 단체 사진 #무대"]) {
    assert.deepEqual(featuredCaption(title), { title, stage: "" });
  }
});

test("홈에서는 끝의 명시적인 참여자 표기만 곡명과 분리한다", () => {
  assert.deepEqual(featuredTitleParts("퇴사할게여 (Narr. 기안84)"), { title: "퇴사할게여", credit: "Narr. 기안84" });
  assert.deepEqual(featuredTitleParts("Again [feat. Guest]"), { title: "Again", credit: "feat. Guest" });
  const title = "체포하겠어 (You’re Under Arrest)";
  assert.deepEqual(featuredTitleParts(title), { title, credit: "" });
});

test("휴대폰 바인더 짧은 제목: 곡명이 있으면 곡명, 없으면 앞 날짜와 [ … ]·| 뒤 방송 정보를 뗀다", () => {
  const { shortCardTitle } = modules({})("lib/featured-caption.ts");
  assert.equal(shortCardTitle("260502 키키 키야 'Delulu' 직캠"), "Delulu");
  assert.equal(shortCardTitle("[4K] NMIXX(엔믹스) - Heavy Serenade [불후의 명곡2] | KBS 261031 방송"), "NMIXX(엔믹스) - Heavy Serenade");
  assert.equal(shortCardTitle("220930 프로미스나인 백지헌 직캠"), "프로미스나인 백지헌 직캠");
  assert.equal(shortCardTitle("무대", "곡명: 미스터"), "미스터");
  assert.equal(shortCardTitle("프로미스나인 백지헌 직캠 'Stay This Way' @ 한국교통대 축제｜Spinel"), "Stay This Way");
  assert.equal(shortCardTitle("[K-Choreo 8K] 아일릿 직캠 'It's Me' (ILLIT Choreography) @MusicBank 260529"), "It's Me");
  assert.equal(shortCardTitle("260529 Hearts2Hearts 하츠투하츠 'FOCUS' (이안 직캠) 한양대학교 축제"), "FOCUS");
  // 음악방송 제목 앞의 따옴표는 곡명이 아니라 꼬리표
  assert.equal(shortCardTitle("'COMEBACK' KISS OF LIFE - SWEAT #엠카운트다운 EP.940 | Mnet 260806 방송"), "KISS OF LIFE - SWEAT");
  assert.equal(shortCardTitle("'최초 공개' KISS OF LIFE - WHAT! #엠카운트다운 EP.942 | Mnet 260820 방송"), "KISS OF LIFE - WHAT!");
  assert.equal(shortCardTitle("[COMEBACK] KISS OF LIFE (키스 오브 라이프) - SWEAT l Show Champion l EP.607 l 260812"), "KISS OF LIFE (키스 오브 라이프) - SWEAT");
  assert.equal(shortCardTitle("[스페셜 선공개] 근접촬영원본 ITZY - Motto ⭐260614 방송예정⭐  [열린 음악회/Open Concert] | KBS 방송"), "근접촬영원본 ITZY - Motto");
  assert.equal(shortCardTitle("[4K] 전소미(JEON SOMI) 「DUMB DUMB」 세로 직캠 @카스쿨 페스티벌 2025"), "DUMB DUMB");
  // 직캠이 아니면 따옴표만으로 곡명이라 보지 않는다
  assert.equal(shortCardTitle("오늘 'vlog' 브이로그｜일상"), "오늘 'vlog' 브이로그");
  // 다 떼면 비는 제목은 원래 제목으로
  assert.equal(shortCardTitle("[직캠] [4K]"), "[직캠] [4K]");
});
