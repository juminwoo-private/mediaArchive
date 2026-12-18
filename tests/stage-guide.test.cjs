const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const load = modules();
const { archivedAppearance, archivedStageMetadata, collectedAppearance, filterMissingStageWeeks, guideEvidenceUrl, stageDate, stageSongSelection, stageSongsMatch, stageWeeks, summarizeStageCollection } = load("lib/stage-guide.ts");
const { possibleShows } = load("lib/broadcast-stages.ts");
const { musicShows } = load("lib/person-collection-shared.ts");
const person = { id: "artist-a", name: "가수이름" };
const config = {
  stage: { shows: ["kbs", "mbc"], tracks: "노래제목" },
  format: "video", since: "2024-01-01", query: person.name, exclude: "", interval: 6, limit: 3, reviewOnly: true, enabled: true,
};
const stage = `${musicShows.kbs} · 노래제목`;

function candidate(id, title, overrides = {}) {
  return {
    id, title, stage, stageFilter: config.stage, publishedAt: "2024-03-05T12:00:00Z",
    channel: "공식 채널", duration: 220, reason: "승인 후 등록", format: "video", ...overrides,
  };
}

test("broadcast dates come from the dated broadcast title, never the upload date", () => {
  assert.equal(stageDate("[가수 - 곡] 뮤직뱅크 KBS 240301 방송"), "2024-03-01");
  assert.equal(stageDate("방송일: 2024년 2월 29일"), "2024-02-29");
  assert.equal(stageDate("240301 가수 - 곡 [뮤직뱅크]", true), "2024-03-01");
  assert.equal(stageDate("곡 [240301]", true), "2024-03-01");
  assert.equal(stageDate("곡 240231 방송"), null);
  assert.equal(stageDate("240301 방송, 240305 방송"), null);
  assert.equal(stageDate("번호 240301"), null);
  assert.equal(collectedAppearance(candidate("stagevideo1", "가수이름 - 노래제목 뮤직뱅크"), config, person.name), null);
  const undated = { id: "undated", title: "가수이름 ‘노래제목’ 뮤직뱅크", memo: null };
  assert.deepEqual(archivedStageMetadata(undated), { show: "kbs", song: "노래제목" });
  assert.equal(archivedAppearance(undated), null);
});

test("archive and pending evidence exclude unrelated titles, clips and unconfirmed metadata", () => {
  const title = "가수이름 - 노래제목 [뮤직뱅크] KBS 240301 방송";
  const expected = { show: "kbs", song: "노래제목", date: "2024-03-01" };
  assert.deepEqual(archivedAppearance({ id: "media1", title, memo: `음악방송 · ${stage}` }), { ...expected, mediaId: "media1" });
  assert.deepEqual(archivedAppearance({ id: "media1", title: "가수이름 '노래제목' 뮤직뱅크 KBS 240301 방송", memo: null }), { ...expected, mediaId: "media1" });
  assert.deepEqual(collectedAppearance(candidate("stagevideo1", title), config, person.name), expected);
  assert.equal(collectedAppearance(candidate("stagevideo1", title.replace("가수이름", "다른가수")), config, person.name), null);
  assert.equal(collectedAppearance(candidate("stagevideo1", `${title} 직캠`), config, person.name), null);
  assert.equal(collectedAppearance(candidate("stagevideo1", title, { stageFilter: undefined }), config, person.name), null);
  assert.equal(collectedAppearance(candidate("stagevideo1", title, { override: true }), config, person.name), null);
  assert.equal(archivedAppearance({ id: "media1", title: `${title} 비하인드`, memo: `음악방송 · ${stage}` }), null);
});

test("default songs prefer owned broadcast records inside the date range", () => {
  const appearances = [
    { show: "kbs", song: "SHEESH", date: "2024-04-12", mediaId: "stage1" },
    { show: "mbc", song: "FOREVER", date: "2024-07-06" },
    { show: "sbs", song: "DRIP", date: "2024-11-10", mediaId: "stage2" },
  ];
  const otherSongs = ["A configured song"];
  assert.equal(stageSongSelection(appearances, otherSongs, "").song, "DRIP");
  assert.equal(stageSongSelection(appearances, otherSongs, "", { to: "2024-07-06" }).song, "SHEESH");
  assert.equal(stageSongSelection(appearances, otherSongs, "", { from: "2024-07-06", to: "2024-07-06" }).song, "FOREVER");
  assert.equal(stageSongSelection(appearances, otherSongs, "A configured song").song, "A configured song");
  assert.equal(stageSongSelection(appearances, otherSongs, "A new song").song, "A new song");
  const aliases = [{ show: "kbs", song: "Spring (봄날)", date: "2024-03-01", mediaId: "stage1" }];
  const selected = stageSongSelection(aliases, ["봄날"], "Spring");
  assert.equal(selected.song, "Spring");
  assert.equal(stageSongSelection(aliases, ["봄날"], "").song, "봄날");
  assert.equal(stageWeeks(aliases, selected.song).length, 1);
});

test("single-character song titles require an exact normalized match", () => {
  assert.equal(stageSongsMatch("봄", "봄"), true);
  assert.equal(stageSongsMatch("X", "ｘ"), true);
  assert.equal(stageSongsMatch("봄", "봄날"), false);
  assert.equal(stageSongsMatch("X", "EX"), false);
  assert.equal(stageSongsMatch("X", "X!"), false);
  assert.equal(stageSongsMatch("!", "!"), false);
});

test("compilations and challenges supply no song options and one-take clips supply no main stages", () => {
  const examples = [
    ["BABYMONSTER - 음악방송 무대.zip [뮤직뱅크]", "BABYMONSTER"],
    ["ITZY - UNTOUCHABLE Dance Challenge [뮤직뱅크]", "ITZY"],
  ];
  for (const [title, artist] of examples) {
    assert.deepEqual(archivedStageMetadata({ title, memo: null }, artist), { show: undefined, song: "" });
  }
  const performance = "가수이름 - 노래제목 [뮤직뱅크] KBS 240301 방송";
  assert.deepEqual(possibleShows(config.stage, performance), ["kbs"]);
  for (const marker of ["원테이크 4K Bonus Ver.", "One-Take 4K", "One Take Cam"]) {
    const title = `[${marker}] ${performance}`;
    assert.deepEqual(possibleShows(config.stage, title), []);
    assert.equal(archivedAppearance({ id: "media1", title, memo: `음악방송 · ${stage}` }), null);
    assert.equal(collectedAppearance(candidate("stagevideo1", title), config, person.name), null);
  }
});

test("the weekly matrix prefers an owned video and leaves other broadcast slots unknown", () => {
  const base = { show: "kbs", song: "Test Song", date: "2024-03-01" };
  const [latest, preceding] = stageWeeks([
    { ...base, sourceUrl: "https://www.youtube.com/watch?v=stagevideo1" },
    { ...base, song: "test song", mediaId: "media1" },
    { ...base, show: "mbc", date: "2024-03-02" },
    { ...base, show: "sbs", date: "2024-02-25" },
    { ...base, show: "mnet", song: "Different Song" },
  ], "testsong");
  assert.equal(latest.monday, "2024-02-26");
  assert.equal(latest.sunday, "2024-03-03");
  assert.equal(latest.cells.kbs.length, 1);
  assert.equal(latest.cells.kbs[0].status, "owned");
  assert.equal(latest.cells.kbs[0].mediaId, "media1");
  assert.equal(latest.cells.kbs[0].sourceUrl, "https://www.youtube.com/watch?v=stagevideo1");
  assert.equal(latest.cells.mbc[0].status, "missing");
  assert.equal(latest.cells.mnet, undefined);
  assert.equal(latest.cells.sbs, undefined);
  assert.equal(preceding.monday, "2024-02-19");
  assert.equal(preceding.sunday, "2024-02-25");
});

test("official evidence links require HTTPS on a recognized publisher", () => {
  assert.equal(guideEvidenceUrl("https://program.kbs.co.kr/1tv/episode"), "https://program.kbs.co.kr/1tv/episode");
  assert.equal(guideEvidenceUrl("https://youtu.be/stagevideo1"), "https://youtu.be/stagevideo1");
  for (const value of ["http://sbs.co.kr/show", "https://kbs.co.kr.example.com/show", "https://sbs.co.kr/", "https://user@sbs.co.kr/show"]) {
    assert.equal(guideEvidenceUrl(value), null);
  }
});

test("known private and trashed videos stay out of the guide, including pending copies", async () => {
  const uploads = ["hiddenxxxxx", "trashedxxxx", "publicxxxxx", "missingshow"];
  const reviews = uploads.map((videoId, index) => ({
    videoId, payload: JSON.stringify(candidate(videoId, `가수이름 - 노래제목 [뮤직뱅크] KBS 24030${index + 1} 방송`)),
  }));
  const rows = uploads.slice(0, 3).map((videoId, index) => ({
    id: `media${index}`, isHidden: index === 0, deletedAt: index === 1 ? new Date() : null,
    sourceUrl: `https://youtu.be/${videoId}`,
  }));
  const prisma = {
    $queryRaw: async ([sql]) => {
      if (sql.includes("sqlite_master")) return [{ name: "PersonCollectionRule" }, { name: "PersonCollectionItem" }];
      return sql.includes("SELECT config") ? [{ config: JSON.stringify(config) }] : reviews;
    },
    media: { findMany: async ({ where }) => {
      if (where.personId) {
        assert.equal(where.isHidden, false);
        assert.equal(where.deletedAt, null);
        return [];
      }
      return rows;
    } },
    settings: { findMany: async () => [] },
  };
  const { loadStageGuide } = modules({ "./prisma": { prisma } })("lib/stage-guide-store.ts");
  const { appearances } = await loadStageGuide(person, true);
  assert.deepEqual(appearances.map(row => [row.date, row.mediaId]), [["2024-03-03", "media2"], ["2024-03-04", undefined]]);
  assert.deepEqual(await loadStageGuide(person), { appearances: [], criteria: undefined, videos: [] });
});

test("summarizeStageCollection은 0건·전부 보유·일부 대기·복수 곡·한영 별칭·기간 변경·미보유 필터를 정확히 집계한다", () => {
  const shows = ["kbs", "mbc", "sbs"];

  // 1. 0건
  const emptySummary = summarizeStageCollection([], shows);
  assert.deepEqual(emptySummary.owned, 0);
  assert.equal(emptySummary.confirmed, 0);
  assert.equal(emptySummary.missing, 0);
  assert.equal(emptySummary.queued, 0);
  assert.equal(emptySummary.rate, null);

  // 2. 전부 보유 (한영 별칭 중복 병합 + 같은 날 다른 곡 별도 집계)
  const ownedAppearances = [
    { show: "kbs", song: "Spring (봄날)", date: "2024-03-01", sourceUrl: "https://youtu.be/aaaaaaaaaaa" },
    { show: "kbs", song: "봄날", date: "2024-03-01", mediaId: "m1" },
    { show: "kbs", song: "다른 곡", date: "2024-03-01", mediaId: "m2" },
    { show: "mbc", song: "봄날", date: "2024-03-02", mediaId: "m3" },
  ];
  const ownedWeeks = stageWeeks(ownedAppearances, "");
  const allOwnedSummary = summarizeStageCollection(ownedWeeks, shows);
  assert.equal(allOwnedSummary.confirmed, 3);
  assert.equal(allOwnedSummary.owned, 3);
  assert.equal(allOwnedSummary.missing, 0);
  assert.equal(allOwnedSummary.rate, 100);
  assert.deepEqual(filterMissingStageWeeks(ownedWeeks, shows), []);

  // 3. 다수 주차(2페이지 분량 이상) + 일부 대기 + 기간 필터 + 미보유만 필터 시 전체 수집률 불변
  const multiWeeksAppearances = [];
  for (let i = 0; i < 15; i += 1) {
    const day = String(1 + i).padStart(2, "0");
    // 각 주 월요일 간격으로 15주 생성
    const date = new Date(Date.UTC(2024, 0, 1 + i * 7)).toISOString().slice(0, 10);
    multiWeeksAppearances.push({
      show: "kbs",
      song: "타이틀",
      date,
      ...(i < 10 ? { mediaId: `m-${day}` } : { sourceUrl: `https://youtu.be/miss${day.padEnd(7, "0")}` }),
    });
  }
  const allMultiWeeks = stageWeeks(multiWeeksAppearances, "타이틀");
  assert.equal(allMultiWeeks.length, 15);
  const queuedUrls = new Set(["https://youtu.be/miss1100000"]);
  const fullSummary = summarizeStageCollection(allMultiWeeks, shows, url => queuedUrls.has(url));
  assert.equal(fullSummary.confirmed, 15);
  assert.equal(fullSummary.owned, 10);
  assert.equal(fullSummary.missing, 5);
  assert.equal(fullSummary.queued, 1);
  assert.equal(fullSummary.rate, 67);

  // 미보유만 보기: 미보유 0건인 10주는 숨겨지고 5주만 남아 1페이지로 재계산되지만 전체 요약 분모/분자는 그대로 유지됨
  const missingOnly = filterMissingStageWeeks(allMultiWeeks, shows);
  assert.equal(missingOnly.length, 5);
  assert.equal(Math.max(1, Math.ceil(missingOnly.length / 12)), 1);
  assert.equal(fullSummary.confirmed, 15);
  assert.equal(fullSummary.rate, 67);

  // 기간 필터
  const rangedWeeks = stageWeeks(multiWeeksAppearances, "타이틀", { from: "2024-03-01", to: "2024-04-30" });
  const rangedSummary = summarizeStageCollection(rangedWeeks, shows, url => queuedUrls.has(url));
  assert.ok(rangedSummary.confirmed < fullSummary.confirmed);
  assert.equal(rangedSummary.byShow.find(s => s.show === "kbs").confirmed, rangedSummary.confirmed);
});
