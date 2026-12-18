const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { buildHomeFeed } = modules()("lib/home-feed.ts");

const sampleMedia = (id, personId, personName, extra = {}) => ({
  id,
  person: personId ? { id: personId, name: personName } : null,
  thumbnailPath: `/media/${id}.webp`,
  viewCount: 3,
  createdAt: "2026-12-10T12:00:00Z",
  ...extra,
});

test("신규 계정 온보딩 자동 노출 판정은 시청 기록·홈 설정·팔로우·온보딩이 모두 없고 가수가 있을 때만 참이다", () => {
  const settingsMap = new Map();
  let watchCount = 0;
  let followRows = [];

  const prisma = {
    settings: {
      findUnique: async ({ where }) => settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null,
      upsert: async ({ where, create, update }) => {
        settingsMap.set(where.key, settingsMap.has(where.key) ? update.value : create.value);
        return { key: where.key, value: settingsMap.get(where.key) };
      },
    },
    watchProgress: {
      count: async () => watchCount,
    },
    $executeRaw: async () => 0,
    $queryRaw: async () => followRows.map(personId => ({ personId })),
  };

  const load = modules({
    "@/lib/prisma": { prisma },
    "@/lib/artist-follow": { followedArtistIds: async userId => followRows.filter(f => f.userId === userId).map(f => f.personId) },
  });
  const {
    isNewAccountForArtistOnboarding,
    getArtistOnboardingState,
    setArtistOnboardingState,
    shouldAutoShowArtistOnboarding,
  } = load("lib/artist-onboarding.ts");

  return (async () => {
    assert.equal(isNewAccountForArtistOnboarding({
      hasOnboardingRecord: false,
      watchProgressCount: 0,
      hasHomePreferences: false,
      followedCount: 0,
      selectableArtistCount: 0,
    }), false);

    assert.equal(await shouldAutoShowArtistOnboarding("new-user", 0), false);
    assert.equal(await shouldAutoShowArtistOnboarding("new-user", 3), true);

    watchCount = 1;
    assert.equal(await shouldAutoShowArtistOnboarding("new-user", 3), false);
    watchCount = 0;

    settingsMap.set("HOME_PREFERENCES:user-with-prefs", JSON.stringify({ order: ["hero"] }));
    assert.equal(await shouldAutoShowArtistOnboarding("user-with-prefs", 3), false);

    followRows = [{ userId: "user-following", personId: "artist-1" }];
    assert.equal(await shouldAutoShowArtistOnboarding("user-following", 3), false);

    await setArtistOnboardingState("new-user", "skipped");
    assert.equal(await shouldAutoShowArtistOnboarding("new-user", 3), false);
    assert.equal((await getArtistOnboardingState("new-user")).status, "skipped");
    assert.equal(await getArtistOnboardingState("other-user"), null);
    assert.equal(await shouldAutoShowArtistOnboarding("other-user", 2), true);
  })();
});

test("홈 오늘의 한 장은 고정 가수 > 관심 가수 > 기존 추천 순으로 우선 선택하고, 비로그인이면 무시한다", () => {
  const media = [
    sampleMedia("general-1", "p3", "일반가수"),
    sampleMedia("follow-1", "p2", "관심가수"),
    sampleMedia("pin-1", "p1", "고정가수"),
  ];
  const now = new Date("2026-12-12T03:00:00Z");

  // 1. 고정 가수와 관심 가수가 모두 있으면 고정 가수 우선
  const withPin = buildHomeFeed(media, new Set(), new Map(), true, now, 8, [], {
    pinnedArtistId: "p1",
    followedArtistIds: ["p2"],
  });
  assert.equal(withPin.featuredId, "pin-1");
  assert.match(withPin.featuredReason, /고정 가수 고정가수/);

  // 2. 고정 가수가 없으면 관심 가수 우선
  const withFollow = buildHomeFeed(media, new Set(), new Map(), true, now, 8, [], {
    pinnedArtistId: null,
    followedArtistIds: ["p2"],
  });
  assert.equal(withFollow.featuredId, "follow-1");
  assert.match(withFollow.featuredReason, /관심 가수 관심가수/);

  // 3. 고정/관심 가수 영상에 후보가 없으면 기존 추천(즐겨찾기 인물의 다른 영상 등)으로 폴백
  const mediaWithFavOther = [...media, sampleMedia("general-2", "p3", "일반가수")];
  const noCandidate = buildHomeFeed(mediaWithFavOther, new Set(["general-1"]), new Map(), true, now, 8, [], {
    pinnedArtistId: "missing-artist",
    followedArtistIds: ["also-missing"],
  });
  assert.equal(noCandidate.featuredId, "general-2");
  assert.match(noCandidate.featuredReason, /즐겨찾기한 일반가수/);

  // 4. 비로그인 사용자는 개인 고정/팔로우 추천을 적용하지 않음
  const anon = buildHomeFeed(media, new Set(), new Map(), false, now, 8, [], {
    pinnedArtistId: "p1",
    followedArtistIds: ["p2"],
  });
  assert.notEqual(anon.featuredReason?.includes("고정 가수"), true);
  assert.notEqual(anon.featuredReason?.includes("관심 가수"), true);
});

test("ArtistOnboardingCard 아바타는 fill 이미지가 카드 전체로 넘치지 않도록 relative/overflow-hidden 격리를 유지한다", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "..");
  const tsx = fs.readFileSync(path.join(root, "components", "ArtistOnboardingCard.tsx"), "utf8");
  const css = fs.readFileSync(path.join(root, "components", "ArtistOnboardingCard.module.css"), "utf8");
  assert.match(tsx, /className=\{`avatar \$\{styles\.avatar\}`\}/);
  const avatarBlock = css.match(/\.avatar\s*\{[^}]*\}/);
  assert.ok(avatarBlock, ".avatar CSS rule should exist");
  assert.match(avatarBlock[0], /position:\s*relative/);
  assert.match(avatarBlock[0], /overflow:\s*hidden/);
  assert.match(avatarBlock[0], /border-radius:\s*50%/);
  assert.match(tsx, /\buseId\(/);
  assert.doesNotMatch(tsx, /id="artist-onboarding-title"|id="artist-onboarding-body"/);
});
