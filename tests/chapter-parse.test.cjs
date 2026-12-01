const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { parseTimestampToSec, parseChapterLines, formatChaptersText } = modules()("lib/chapter-parse.ts");

test("parseTimestampToSec는 MM:SS와 H:MM:SS를 초로 변환하고 잘못된 형식은 거부한다", () => {
  assert.equal(parseTimestampToSec("00:00"), 0);
  assert.equal(parseTimestampToSec("03:45"), 225);
  assert.equal(parseTimestampToSec("1:02:10"), 3730);
  assert.equal(parseTimestampToSec("03:75"), null);
  assert.equal(parseTimestampToSec("abc"), null);
});

test("parseChapterLines는 다양한 유튜브 타임스탬프 형식을 파싱·정렬·종료시각 계산한다", () => {
  const input = [
    "오늘 콘서트 풀캠 모음입니다!",
    "[03:45] 두 번째 곡 - Magnetic",
    "00:00 첫 번째 곡",
    "1:02:10 앵콜 무대 (1:02:10)",
    "구독과 좋아요 부탁드립니다",
    "07:20 - 11:00 빌려온 고양이 (Do the Dance)",
    "체포하겠어 12:30",
  ].join("\n");

  const parsed = parseChapterLines(input, 4200);
  assert.deepEqual(parsed, [
    { label: "첫 번째 곡", startSec: 0, endSec: 225 },
    { label: "두 번째 곡 - Magnetic", startSec: 225, endSec: 440 },
    { label: "빌려온 고양이 (Do the Dance)", startSec: 440, endSec: 660 },
    { label: "체포하겠어", startSec: 750, endSec: 3730 },
    { label: "앵콜 무대 (1:02:10)", startSec: 3730, endSec: 4200 },
  ]);

  const roundTrip = formatChaptersText(parsed);
  assert.equal(roundTrip.split("\n").length, 5);
  assert.match(roundTrip, /^00:00 첫 번째 곡/m);
  assert.match(roundTrip, /^1:02:10 앵콜 무대/m);
});

test("PUT/POST /api/media/[id]/chapters는 권한 검사 후 챕터를 저장하거나 원본에서 불러온다", async () => {
  let savedArgs = null;
  let storedChapters = [];
  const owner = { id: "user-1", role: "EDITOR", secretMode: false };
  const other = { id: "user-2", role: "EDITOR", secretMode: false };
  let activeUser = owner;

  const route = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => activeUser,
      canEditMedia: (u, m) => u.role === "ADMIN" || u.id === m.userId,
      unauthorized: () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
      forbidden: msg => new Response(JSON.stringify({ error: msg }), { status: 403 }),
      notFound: msg => new Response(JSON.stringify({ error: msg }), { status: 404 }),
    },
    "@/lib/prisma": {
      prisma: {
        media: {
          findFirst: async () => ({
            id: "media-1",
            userId: "user-1",
            isHidden: false,
            durationSec: 600,
            sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          }),
        },
      },
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-markers": {
      MAX_CHAPTERS_PER_MEDIA: 100,
      CHAPTER_LABEL_MAX: 100,
      markChaptersManuallyEdited: () => {},
      saveChapters: async (mediaId, chapters) => {
        savedArgs = { mediaId, chapters };
        storedChapters = chapters.map((c, idx) => ({ id: `ch-${idx}`, ...c }));
      },
      getMarkers: async () => ({ segments: [], chapters: storedChapters }),
    },
    "@/lib/external-metadata": {
      fetchYouTubeChaptersFast: async () => [
        { label: "Magnetic", startSec: 0, endSec: 180 },
        { label: "Cherish", startSec: 180, endSec: 600 },
      ],
    },
  })("app/api/media/[id]/chapters/route.ts");

  const ctx = { params: Promise.resolve({ id: "media-1" }) };

  // 권한 없는 사용자는 403
  activeUser = other;
  const forbidRes = await route.PUT(
    new Request("http://localhost/api/media/media-1/chapters", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "00:00 곡1" }),
    }),
    ctx,
  );
  assert.equal(forbidRes.status, 403);

  // 소유자는 타임스탬프 텍스트로 저장 성공
  activeUser = owner;
  const putRes = await route.PUT(
    new Request("http://localhost/api/media/media-1/chapters", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "00:00 인트로\n01:30 본 무대" }),
    }),
    ctx,
  );
  assert.equal(putRes.status, 200);
  const putData = await putRes.json();
  assert.equal(savedArgs.mediaId, "media-1");
  assert.equal(putData.chapters.length, 2);
  assert.equal(putData.chapters[0].endSec, 90);
  assert.equal(putData.chapters[1].endSec, 600);

  // POST로 원본 YouTube 챕터 가져오기
  const postRes = await route.POST(new Request("http://localhost/api/media/media-1/chapters", { method: "POST" }), ctx);
  assert.equal(postRes.status, 200);
  const postData = await postRes.json();
  assert.equal(postData.imported, 2);
  assert.equal(postData.chapters[1].label, "Cherish");
});
