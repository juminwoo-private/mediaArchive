const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("관심 가수 새 영상 2건은 1개 알림으로 묶이고, 읽음 처리·계정 격리·팔로우 해제·숨김/삭제·권한을 정확히 반영한다", async () => {
  const settingsMap = new Map();
  let followedByUser = new Map([
    ["user-a", ["p1"]],
    ["user-b", ["p1"]],
  ]);
  const mediaList = [
    // 첫 팔로우 시점 이전의 과거 영상 (폭주 방지로 제외되어야 함)
    {
      id: "old-vid",
      personId: "p1",
      title: "과거 무대 영상",
      memo: null,
      type: "VIDEO",
      isHidden: false,
      deletedAt: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
    },
    // 팔로우 이후 새 영상 2건
    {
      id: "new-vid-1",
      personId: "p1",
      title: "새 무대 1",
      memo: null,
      type: "VIDEO",
      isHidden: false,
      deletedAt: null,
      createdAt: new Date("2026-12-12T10:00:00Z"),
    },
    {
      id: "new-vid-2",
      personId: "p1",
      title: "새 무대 2",
      memo: null,
      type: "VIDEO",
      isHidden: false,
      deletedAt: null,
      createdAt: new Date("2026-12-13T10:00:00Z"),
    },
    // 숨김 영상 (일반 사용자/시크릿 꺼짐에서 제외)
    {
      id: "hidden-vid",
      personId: "p1",
      title: "시크릿 영상",
      memo: null,
      type: "VIDEO",
      isHidden: true,
      deletedAt: null,
      createdAt: new Date("2026-12-14T10:00:00Z"),
    },
  ];
  const collectionReviewRows = [
    { personId: "p1", waiting: 2, latestActionAt: "2026-12-14T12:00:00Z" },
  ];

  settingsMap.set("ARTIST_FOLLOW_META:user-a", JSON.stringify({ p1: "2026-12-10T00:00:00Z" }));
  settingsMap.set("ARTIST_FOLLOW_META:user-b", JSON.stringify({ p1: "2026-12-10T00:00:00Z" }));
  settingsMap.set(
    "STAGE_CONFIRMATION:p1:test1",
    JSON.stringify({
      show: "sbs",
      song: "Cherish",
      date: "2026-12-14",
      sourceUrl: "https://youtu.be/missing1234",
      confirmedAt: "2026-12-14T09:00:00Z",
    }),
  );

  const matchMedia = (where, row) => {
    if (!where) return true;
    if (Array.isArray(where.AND)) {
      if (!where.AND.every(clause => matchMedia(clause, row))) return false;
    } else if (where.AND && typeof where.AND === "object") {
      if (!matchMedia(where.AND, row)) return false;
    }
    if (Array.isArray(where.OR) && !where.OR.some(clause => matchMedia(clause, row))) return false;
    if (where.personId && row.personId !== where.personId) return false;
    if (where.type && row.type !== where.type) return false;
    if (where.deletedAt === null && row.deletedAt !== null) return false;
    if (where.isHidden === false && row.isHidden !== false) return false;
    if (where.createdAt?.gt && !(row.createdAt > where.createdAt.gt)) return false;
    return true;
  };

  const prisma = {
    settings: {
      findUnique: async ({ where }) => settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null,
      findMany: async ({ where }) => {
        const prefix = where?.key?.startsWith ?? "";
        return [...settingsMap.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([, value]) => ({ value }));
      },
      upsert: async ({ where, create, update }) => {
        settingsMap.set(where.key, settingsMap.has(where.key) ? update.value : create.value);
        return { key: where.key, value: settingsMap.get(where.key) };
      },
    },
    person: {
      findMany: async ({ where }) => {
        const ids = where?.id?.in ?? [];
        return ids.filter(id => id === "p1").map(id => ({ id, name: "아일릿" }));
      },
    },
    media: {
      count: async ({ where }) => mediaList.filter(row => matchMedia(where, row)).length,
      findMany: async ({ where }) => {
        if (where?.personId) {
          return mediaList
            .filter(row => matchMedia(where, row))
            .sort((a, b) => b.createdAt - a.createdAt);
        }
        return [];
      },
    },
    $queryRaw: async ([sql]) => {
      if (sql.includes("sqlite_master")) return [{ name: "PersonCollectionRule" }, { name: "PersonCollectionItem" }];
      assert.match(sql, /PersonCollectionRule/);
      assert.match(sql, /json_extract/);
      return collectionReviewRows;
    },
  };

  const { getWorkCenterFeed, markWorkCenterFeedRead } = modules({
    "@/lib/prisma": { prisma },
    "@/lib/artist-follow": {
      followedArtistIds: async userId => followedByUser.get(userId) ?? [],
      ensureArtistFollowMetaBaseline: async userId => JSON.parse(settingsMap.get(`ARTIST_FOLLOW_META:${userId}`) ?? "{}"),
    },
    "@/lib/stage-guide-store": {
      stagePersonFilter: {},
      loadStageGuide: async () => ({
        appearances: [{ show: "sbs", song: "Cherish", date: "2026-12-14", sourceUrl: "https://youtu.be/missing1234" }],
        criteria: undefined,
        videos: [],
      }),
    },
  })("lib/work-center-feed.ts");

  const userA = { id: "user-a", username: "a", role: "USER", secretMode: false };
  const userB = { id: "user-b", username: "b", role: "USER", secretMode: false };
  const admin = { id: "admin-1", username: "adm", role: "ADMIN", secretMode: false };
  const now = new Date("2026-12-15T00:00:00Z");

  // 1. userA는 새 영상 2건이 가수별 1건("새 영상 2건")으로 묶이고, 과거 영상/숨김/관리자 검토는 제외됨
  const feedA1 = await getWorkCenterFeed(userA, now);
  const artistNewsA = feedA1.items.find(i => i.kind === "artist-new");
  const missingNewsA = feedA1.items.find(i => i.kind === "stage-missing");
  assert.ok(artistNewsA);
  assert.equal(artistNewsA.count, 2);
  assert.equal(artistNewsA.artistId, "p1");
  assert.equal(artistNewsA.title, "아일릿 새 영상 2건");
  assert.equal(artistNewsA.href, `/play/new-vid-2?person=${encodeURIComponent("아일릿")}`);
  assert.ok(missingNewsA);
  assert.match(missingNewsA.href, /^\/discover\/stages\?/);
  assert.match(missingNewsA.href, /missing=1/);
  assert.equal(feedA1.items.some(i => i.kind === "collection-review"), false);
  assert.equal(feedA1.unreadCount, 2);

  // 2. 읽음 처리 후 재조회해도 배지가 되살아나지 않음 + userB는 독립적으로 안 읽음 유지
  await markWorkCenterFeedRead("user-a", feedA1.items.map(i => i.id));
  const feedA2 = await getWorkCenterFeed(userA, now);
  assert.equal(feedA2.unreadCount, 0);

  const feedB1 = await getWorkCenterFeed(userB, now);
  assert.equal(feedB1.unreadCount, 2);

  // 3. 관리자(ADMIN)에게만 자동 수집 검토 항목 노출 (규칙 일치 건수 + /manage?collection=... 이동)
  const feedAdmin = await getWorkCenterFeed(admin, now);
  const reviewItem = feedAdmin.items.find(i => i.kind === "collection-review");
  assert.ok(reviewItem);
  assert.equal(reviewItem.count, 2);
  assert.equal(reviewItem.title, "아일릿 · 자동 수집 검토 2건");
  assert.equal(reviewItem.href, "/manage?collection=p1");

  // 4. 팔로우 해제 시 userB 알림에서 해당 가수 알림/도감 알림 즉시 제외
  followedByUser.set("user-b", []);
  const feedB2 = await getWorkCenterFeed(userB, now);
  assert.equal(feedB2.items.length, 0);
  assert.equal(feedB2.unreadCount, 0);
});

test("관심 가수 새 영상 1건이면 인물 필터 쿼리 없이 해당 영상 재생 링크로 바로 이동한다", async () => {
  const settingsMap = new Map([
    ["ARTIST_FOLLOW_META:user-single", JSON.stringify({ p1: "2026-12-12T12:00:00Z" })],
  ]);
  const mediaList = [
    {
      id: "only-new-vid",
      personId: "p1",
      title: "신규 단독 직캠",
      memo: null,
      type: "VIDEO",
      isHidden: false,
      deletedAt: null,
      createdAt: new Date("2026-12-13T10:00:00Z"),
    },
  ];
  const prisma = {
    settings: {
      findUnique: async ({ where }) => settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null,
      findMany: async () => [],
      upsert: async ({ where, create, update }) => {
        settingsMap.set(where.key, settingsMap.has(where.key) ? update.value : create.value);
        return { key: where.key, value: settingsMap.get(where.key) };
      },
    },
    person: {
      findMany: async () => [{ id: "p1", name: "아일릿" }],
    },
    media: {
      count: async () => 1,
      findMany: async () => mediaList,
    },
  };

  const { getWorkCenterFeed } = modules({
    "@/lib/prisma": { prisma },
    "@/lib/artist-follow": {
      followedArtistIds: async () => ["p1"],
      ensureArtistFollowMetaBaseline: async () => JSON.parse(settingsMap.get("ARTIST_FOLLOW_META:user-single")),
    },
    "@/lib/stage-guide-store": {
      stagePersonFilter: {},
      loadStageGuide: async () => ({ appearances: [], criteria: undefined, videos: [] }),
    },
  })("lib/work-center-feed.ts");

  const feed = await getWorkCenterFeed({ id: "user-single", username: "s", role: "USER", secretMode: false }, new Date("2026-12-15T00:00:00Z"));
  const artistNews = feed.items.find(item => item.kind === "artist-new");
  assert.ok(artistNews);
  assert.equal(artistNews.count, 1);
  assert.equal(artistNews.artistId, "p1");
  assert.equal(artistNews.href, "/play/only-new-vid");
});
