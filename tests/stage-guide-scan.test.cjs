const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

const load = modules();
const {
  archivedAppearance,
  pickPreferredStageSong,
  stageDate,
  stageSongsMatch,
  stageWeeks,
} = load("lib/stage-guide.ts");
const {
  collectArtistAliasesFromTitles,
  scanBroadcastStagesForSong,
} = load("lib/stage-guide-scan.ts");

test("대시 형식 음악방송 제목과 제목 끝 날짜를 인식하고 한·영 곡명을 하나의 표로 통합한다", () => {
  assert.equal(stageDate("번호 240301"), null);
  assert.equal(
    stageDate("[뮤뱅 원테이크 4K HDR] 아일릿 (ILLIT) '체포하겠어' 4K Bonus Ver. @뮤직뱅크 (Music Bank) 261030", true),
    "2026-10-30",
  );

  const kbs = archivedAppearance({
    id: "m-kbs",
    title: "체포하겠어 - 아일릿(ILLIT) [뮤직뱅크/Music Bank] | KBS 261113 방송",
    memo: null,
  }, "아일릿");
  const mbc = archivedAppearance({
    id: "m-mbc",
    title: "ILLIT (아일릿) - You’re Under Arrest (체포하겠어) | Show! MusicCore | MBC261114방송",
    memo: null,
  }, "아일릿");
  const sbs = archivedAppearance({
    id: "m-sbs",
    title: "Lovesick - 채령 (ITZY) | SBS 261122 방송",
    memo: null,
  }, "잇지");

  assert.deepEqual(kbs, { show: "kbs", song: "체포하겠어", date: "2026-11-13", mediaId: "m-kbs" });
  assert.deepEqual(mbc, { show: "mbc", song: "You're Under Arrest (체포하겠어)", date: "2026-11-14", mediaId: "m-mbc" });
  assert.deepEqual(sbs, { show: "sbs", song: "Lovesick", date: "2026-11-22", mediaId: "m-sbs" });

  assert.equal(stageSongsMatch(kbs.song, mbc.song), true);
  assert.equal(pickPreferredStageSong([mbc.song, kbs.song]), "체포하겠어");

  const weeks = stageWeeks([kbs, mbc], "체포하겠어");
  assert.equal(weeks.length, 1);
  assert.equal(weeks[0].cells.kbs[0].status, "owned");
  assert.equal(weeks[0].cells.mbc[0].status, "owned");
});

test("scanBroadcastStagesForSong은 공식 본무대만 필터링해 중복 없이 저장한다", async () => {
  const saved = [];
  const aliases = collectArtistAliasesFromTitles("아일릿", [
    "체포하겠어 - 아일릿(ILLIT) [뮤직뱅크/Music Bank] | KBS 261113 방송",
  ]);
  assert.ok(aliases.includes("ILLIT"));

  const result = await scanBroadcastStagesForSong({
    person: { id: "p-illit", name: "아일릿" },
    song: "체포하겠어",
    shows: ["kbs", "mbc", "sbs"],
    artistAliases: aliases,
    songAliases: ["You're Under Arrest (체포하겠어)"],
    runYtDlp: async url => {
      if (url.includes("@kbskpop")) {
        return [
          { id: "wnP27wBrSs8", title: "체포하겠어 - 아일릿(ILLIT) [뮤직뱅크/Music Bank] | KBS 261204 방송" },
          { id: "dup261204xx", title: "체포하겠어 - 아일릿(ILLIT) [뮤직뱅크/Music Bank] | KBS 261204 방송" },
          { id: "3VwercQ_aDM", title: "체포하겠어 - 아일릿(ILLIT) [뮤직뱅크/Music Bank] | KBS 261113 방송" },
          { id: "otherSongxx", title: "NOT CUTE ANYMORE - 아일릿(ILLIT) [뮤직뱅크/Music Bank] | KBS 251128 방송" },
          { id: "otherGroup1", title: "체포하겠어 - 다른가수 [뮤직뱅크/Music Bank] | KBS 261113 방송" },
        ];
      }
      if (url.includes("@mbckpop")) {
        return [
          { id: "Kjw8Mggqyoc", title: "ILLIT (아일릿) - You’re Under Arrest (체포하겠어) | Show! MusicCore | MBC261205방송" },
          { id: "aKbygT_nWrA", title: "[#음중풀캠] ILLIT (아일릿) – 체포하겠어 FullCam | 쇼! 음악중심 | MBC261205" },
          { id: "rUBszh4SAFk", title: "ILLIT(아일릿).zip 📂 MAGNETIC부터 체포하겠어까지 | Show! MusicCore" },
        ];
      }
      return [
        { id: "DAnG5z84bK4", title: "체포하겠어 - 아일릿 (ILLIT) | SBS 261206 방송" },
        { id: "mHXcFxYjk_w", title: "매점 털어버린 아일릿 체포하겠어 #인기가요끝나면매점가요2 EP.24" },
      ];
    },
    saveConfirmation: async (personId, ep) => {
      saved.push({ personId, ep });
    },
  });

  assert.equal(result.scannedChannels, 3);
  assert.equal(result.failedChannels, 0);
  assert.equal(result.found, 4);
  assert.equal(result.saved, 4);
  assert.deepEqual(
    saved.map(row => `${row.ep.show}:${row.ep.date}:${row.ep.sourceUrl}`),
    [
      "sbs:2026-12-06:https://www.youtube.com/watch?v=DAnG5z84bK4",
      "mbc:2026-12-05:https://www.youtube.com/watch?v=Kjw8Mggqyoc",
      "kbs:2026-12-04:https://www.youtube.com/watch?v=wnP27wBrSs8",
      "kbs:2026-11-13:https://www.youtube.com/watch?v=3VwercQ_aDM",
    ],
  );
});

test("stageWeeks와 scanBroadcastStagesForSong은 지정한 기간 내 무대만 필터링한다", async () => {
  const kbs1 = { show: "kbs", song: "DESERVE", date: "2026-10-16", mediaId: "m1" };
  const sbs2 = { show: "sbs", song: "DESERVE", date: "2026-10-25", mediaId: "m2" };
  const sbs3 = { show: "sbs", song: "DESERVE", date: "2026-11-01", mediaId: "m3" };
  const filteredWeeks = stageWeeks([kbs1, sbs2, sbs3], "DESERVE", { from: "2026-10-20", to: "2026-10-31" });
  assert.equal(filteredWeeks.length, 1);
  assert.equal(filteredWeeks[0].cells.sbs[0].date, "2026-10-25");

  const capturedLimits = [];
  const saved = [];
  const result = await scanBroadcastStagesForSong({
    person: { id: "p-bm", name: "베이비몬스터" },
    song: "DESERVE",
    shows: ["sbs"],
    from: "2026-10-20",
    to: "2026-10-31",
    artistAliases: ["BABYMONSTER"],
    runYtDlp: async (_url, playlistEnd) => {
      capturedLimits.push(playlistEnd);
      return [
        { id: "old11111111", title: "DESERVE - BABYMONSTER | SBS 261018 방송" },
        { id: "in111111111", title: "DESERVE - BABYMONSTER | SBS 261025 방송" },
        { id: "new11111111", title: "DESERVE - BABYMONSTER | SBS 261101 방송" },
      ];
    },
    saveConfirmation: async (_id, ep) => { saved.push(ep.date); },
  });

  assert.equal(capturedLimits[0], 40);
  assert.equal(result.found, 1);
  assert.deepEqual(saved, ["2026-10-25"]);
});

test("StageGuidePicker와 ScanStagesButton은 형제 키 충돌을 피하기 위해 고유한 key 접두사를 사용한다", () => {
  const source = fs.readFileSync(path.join(__dirname, "../app/discover/stages/page.tsx"), "utf8");
  const pickerKey = source.match(/<StageGuidePicker\s+key=\{`([^`]+)`\}/);
  const scanKey = source.match(/<ScanStagesButton\s+key=\{`([^`]+)`\}/);
  assert.ok(pickerKey, "StageGuidePicker key should be present");
  assert.ok(scanKey, "ScanStagesButton key should be present");
  assert.ok(pickerKey[1].startsWith("picker:"));
  assert.ok(scanKey[1].startsWith("scan:"));
  assert.notEqual(pickerKey[1], scanKey[1]);
});

test("scanner matches complete song candidates, including one-letter songs and known aliases", async () => {
  const rows = [
    ["MONSTER", "261201"],
    ["ON", "261202"],
    ["IAMX", "261203"],
    ["I AM", "261204"],
    ["X", "261205"],
    ["You’re Under Arrest", "261206"],
    ["봄날", "261207"],
    ["봄", "261208"],
  ].map(([song, date]) => ({ id: `video${date}`, title: `${song} - ILLIT | SBS ${date} 방송` }));
  for (const [song, date, alias] of [
    ["ON", "2026-12-02"],
    ["I AM", "2026-12-04"],
    ["X", "2026-12-05"],
    ["봄", "2026-12-08"],
    ["체포하겠어", "2026-12-06", "You're Under Arrest"],
  ]) {
    const result = await scanBroadcastStagesForSong({
      person: { id: "p-illit", name: "ILLIT" },
      song,
      songAliases: alias ? [alias] : [],
      shows: ["sbs"],
      runYtDlp: async () => rows,
      saveConfirmation: async () => {},
    });
    assert.deepEqual(result.episodes.map(ep => ep.date), [date]);
  }
});

test("rescans preserve manual links, recognize legacy keys, and report per-channel and save failures", async () => {
  const settings = new Map();
  const tx = {
    person: { findUnique: async () => ({ id: "p" }) },
    media: { findFirst: async () => ({ id: "owned" }) },
    settings: {
      findMany: async ({ where }) => [...settings].filter(([key]) => key.startsWith(where.key.startsWith))
        .map(([, value]) => ({ value })),
      upsert: async ({ where, create }) => {
        if (JSON.parse(create.value).date === "2026-12-04") throw new Error("write failed");
        settings.set(where.key, create.value);
      },
    },
  };
  const load = modules({ "./prisma": { prisma: { $transaction: async cb => cb(tx) } } });
  const { storeStageConfirmation } = load("lib/stage-guide-store.ts");
  const { scanBroadcastStagesForSong } = load("lib/stage-guide-scan.ts");
  const manual = {
    show: "sbs", song: "ON", date: "2026-12-01", mediaId: "owned",
    sourceUrl: "https://www.youtube.com/watch?v=manual00001",
  };
  await storeStageConfirmation("p", manual);
  settings.set("STAGE_CONFIRMATION:p:legacy-key", JSON.stringify({
    ...manual, song: "ON (온)", date: "2026-12-02",
  }));
  const original = new Map(settings);
  const options = {
    person: { id: "p", name: "ILLIT" },
    song: "ON",
    shows: ["sbs", "mbc"],
    runYtDlp: async url => {
      if (url.includes("@mbckpop")) throw new Error("channel failed");
      return [1, 2, 3, 4].map(day => ({
        id: `scanner000${day}`, title: `ON - ILLIT | SBS 26120${day} 방송`,
      }));
    },
  };
  const result = await scanBroadcastStagesForSong(options);
  assert.equal(result.failedChannels, 1);
  assert.equal(result.found, 4);
  assert.equal(result.existing, 2);
  assert.equal(result.saved, 1);
  assert.equal(result.failedSaves, 1);
  assert.equal(settings.size, 3);
  for (const [key, value] of original) assert.equal(settings.get(key), value);

  const rescan = await scanBroadcastStagesForSong(options);
  assert.equal(rescan.existing, 3);
  assert.equal(rescan.saved, 0);
  assert.equal(rescan.failedSaves, 1);
});

test("artist search keeps distinct songs from one show and excludes other artists", async () => {
  const queries = [];
  const saved = [];
  const result = await scanBroadcastStagesForSong({
    person: { id: "empty", name: "ILLIT" }, song: "  ", shows: ["sbs"],
    from: "2025-04-01", to: "2025-04-30",
    runYtDlp: async url => {
      queries.push(new URL(url).searchParams.get("query"));
      return [
        ["Magnetic", "ILLIT", "250406"], ["Cherish", "ILLIT", "250406"],
        ["Magnetic", "ILLIT", "250406"], ["Lovesick", "ITZY", "250406"],
        ["Tick Tack", "ILLIT", "250504"],
      ].map(([song, artist, day], i) => ({ id: "video00000" + i, title: `${song} - ${artist} | SBS ${day} \ubc29\uc1a1` }));
    },
    saveConfirmation: async (_, ep) => { saved.push(ep.song); },
  });
  assert.deepEqual(queries, ["ILLIT"]);
  assert.deepEqual(saved.sort(), ["Cherish", "Magnetic"]);
  const weeks = stageWeeks([...result.episodes, { ...result.episodes[0], mediaId: "owned" }], "");
  assert.equal(weeks[0].cells.sbs.length, 2);
  assert.equal(weeks[0].cells.sbs.filter(cell => cell.mediaId).length, 1);
});

test("artist search strips broadcast captions and excludes member cameras", async () => {
  const result = await scanBroadcastStagesForSong({
    person: { id: "empty", name: "ILLIT" }, song: "",
    runYtDlp: async () => [
      { id: "video000001", title: "'최초 공개' 아일릿 (ILLIT) - jellyous #엠카운트다운 EP.896 | Mnet 250710 방송" },
      { id: "video000002", title: "아일릿(ILLIT) - Magnetic l Show Champion l EP.512 l 240403" },
      { id: "video000003", title: "[쇼챔 원픽캠 4K] ILLIT MINJU - Magnetic (아일릿 민주 - 마그네틱) | Show Champion | EP.512 | 240403" },
    ],
    saveConfirmation: async () => {},
  });
  assert.deepEqual(result.episodes.map(ep => ep.song), ["jellyous", "Magnetic"]);
});
