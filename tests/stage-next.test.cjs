const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const load = modules();
const { pickStageNextRecommendations } = load("lib/stage-next.ts");
const { safePlaybackReturn } = load("lib/library-navigation.ts");

function makeMedia(overrides) {
  return {
    id: "m1",
    title: "아일릿 - Magnetic [뮤직뱅크] KBS 240412 방송",
    memo: "음악방송 · KBS 뮤직뱅크 · Magnetic",
    sourceUrl: null,
    thumbnailPath: "/media/m1.webp",
    recordedAt: "2024-04-12T00:00:00Z",
    createdAt: "2024-04-12T09:00:00Z",
    watchState: "unwatched",
    person: { id: "artist-1", name: "아일릿" },
    tags: [{ tag: { name: "직캠" } }],
    ...overrides,
  };
}

test("1순위(같은 곡 다른 방송)는 이미 본 무대도 포함해 비교 감상을 지원하고, 중복 원본은 제외한다", () => {
  const current = makeMedia({
    id: "cur",
    sourceUrl: "https://www.youtube.com/watch?v=samevideo01",
  });

  const candidates = [
    // 현재 영상과 동일한 ID (제외)
    makeMedia({ id: "cur" }),
    // 현재 영상과 유튜브 ID가 같은 링크 (중복 원본 제외)
    makeMedia({
      id: "dup-current",
      title: "아일릿 - Magnetic [쇼! 음악중심] MBC 240413 방송",
      memo: "음악방송 · MBC 음악중심 · Magnetic",
      sourceUrl: "https://youtu.be/samevideo01",
    }),
    // 1순위: 같은 곡 다른 방송 + 시청 완료(watched)라도 포함됨
    makeMedia({
      id: "stage-watched",
      title: "아일릿 - Magnetic [인기가요] SBS 240414 방송",
      memo: "음악방송 · SBS 인기가요 · Magnetic",
      sourceUrl: "https://youtu.be/stagevideo2",
      watchState: "watched",
    }),
    // 같은 유튜브 영상의 URL 형태가 다른 중복 후보는 1개만 채택
    makeMedia({
      id: "stage-watched-dup",
      title: "아일릿 - Magnetic [엠카운트다운] Mnet 240411 방송",
      memo: "음악방송 · Mnet 엠카운트다운 · Magnetic",
      sourceUrl: "https://www.youtube.com/watch?v=stagevideo2",
      watchState: "watched",
    }),
  ];

  const picked = pickStageNextRecommendations(current, candidates, 3);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].media.id, "stage-watched");
  assert.equal(picked[0].kind, "same-song-stage");
  assert.equal(picked[0].label, "같은 곡 · 다른 무대");
  assert.equal(picked[0].showLabel, "SBS 인기가요");
  assert.equal(picked[0].dateLabel, "2024.04.14");
});

test("1순위(같은 곡 다른 방송) → 2순위(같은 가수 미시청) → 3순위(유사 영상) 순으로 최대 3개를 채운다", () => {
  const current = makeMedia({ id: "cur" });
  const candidates = [
    // 3순위 후보 (다른 가수 + 태그 일치)
    makeMedia({
      id: "similar-1",
      title: "다른가수 - 스페셜 무대",
      memo: null,
      person: { id: "artist-2", name: "다른가수" },
      watchState: "unwatched",
      tags: [{ tag: { name: "직캠" } }],
      createdAt: "2025-01-01T00:00:00Z",
    }),
    // 2순위 후보 (같은 가수 다른 곡, 미시청)
    makeMedia({
      id: "artist-unwatched-1",
      title: "아일릿 - Cherish [뮤직뱅크] KBS 241025 방송",
      memo: "음악방송 · KBS 뮤직뱅크 · Cherish",
      watchState: "unwatched",
      createdAt: "2024-10-25T00:00:00Z",
    }),
    // 같은 가수 다른 곡인데 이미 시청함 → 2순위 탈락
    makeMedia({
      id: "artist-watched-other",
      title: "아일릿 - Tick-Tack [인기가요] SBS 241117 방송",
      memo: "음악방송 · SBS 인기가요 · Tick-Tack",
      watchState: "watched",
    }),
    // 1순위 후보 (같은 곡 다른 방송)
    makeMedia({
      id: "same-song-1",
      title: "아일릿 - Magnetic [음악중심] MBC 240413 방송",
      memo: "음악방송 · MBC 음악중심 · Magnetic",
      watchState: "watched",
    }),
  ];

  const picked = pickStageNextRecommendations(current, candidates, 3);
  assert.deepEqual(picked.map(item => [item.media.id, item.kind]), [
    ["same-song-1", "same-song-stage"],
    ["artist-unwatched-1", "same-artist-unwatched"],
    ["similar-1", "similar"],
  ]);
});

test("곡 근거가 없으면 1순위를 억지로 만들지 않고 일반 추천으로 떨어지고, 후보 0건이면 빈 배열을 반환한다", () => {
  const unidentifiable = makeMedia({
    id: "cur",
    title: "아일릿 연습실 비하인드 영상",
    memo: null,
    tags: [{ tag: { name: "비하인드" } }],
  });
  const candidate = makeMedia({
    id: "other",
    title: "아일릿 브이로그",
    memo: null,
    watchState: "unwatched",
    tags: [{ tag: { name: "비하인드" } }],
  });

  const picked = pickStageNextRecommendations(unidentifiable, [candidate], 3);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].kind, "same-artist-unwatched");
  assert.equal(picked[0].label, "같은 가수 · 안 본 영상");

  assert.deepEqual(pickStageNextRecommendations(unidentifiable, [], 3), []);
});

test("무대 도감에서 들어온 return 쿼리 경로가 안전하게 유지된다", () => {
  const returnPath = "/discover/stages?person=artist-1&song=Magnetic&from=2024-04-01&to=2024-05-01&missing=1&page=2";
  assert.equal(safePlaybackReturn(returnPath), returnPath);
});

test("비로그인·공유 화면(watchState=undefined)에서는 안 본 영상 대신 중립 라벨을 사용하고 recordedAt 날짜 차이도 1순위로 묶는다", () => {
  const current = makeMedia({
    id: "cur-recorded",
    title: "아일릿 - Magnetic [뮤직뱅크] KBS 방송",
    memo: "음악방송 · KBS 뮤직뱅크 · Magnetic",
    recordedAt: "2024-04-12T05:00:00Z",
    watchState: undefined,
  });
  const otherWeekSameShow = makeMedia({
    id: "other-week",
    title: "아일릿 - Magnetic [뮤직뱅크] KBS 방송",
    memo: "음악방송 · KBS 뮤직뱅크 · Magnetic",
    recordedAt: "2024-04-19T05:00:00Z",
    watchState: undefined,
  });
  const otherSongGuest = makeMedia({
    id: "other-song-guest",
    title: "아일릿 - Lucky Girl Syndrome 연습",
    memo: null,
    recordedAt: "2024-04-20T05:00:00Z",
    createdAt: "2024-04-21T00:00:00Z",
    watchState: undefined,
  });

  const picked = pickStageNextRecommendations(current, [otherSongGuest, otherWeekSameShow], 3);
  assert.equal(picked.length, 2);
  assert.deepEqual(picked.map(p => [p.media.id, p.kind, p.label]), [
    ["other-week", "same-song-stage", "같은 곡 · 다른 무대"],
    ["other-song-guest", "same-artist-unwatched", "같은 가수의 다른 영상"],
  ]);
});
