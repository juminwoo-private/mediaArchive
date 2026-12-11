const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { Catalog, MessageProcessor, V09_SPEC_FUNCTIONS } = require("@a2ui/web_core/v0_9");

const root = path.resolve(__dirname, "..");
const cache = new Map();

function loadTs(relPath) {
  const fullPath = path.resolve(root, relPath);
  if (cache.has(fullPath)) return cache.get(fullPath);

  const mod = new Module(fullPath, module);
  mod.paths = Module._nodeModulePaths(path.dirname(fullPath));
  const baseRequire = mod.require.bind(mod);
  mod.require = reqPath => {
    if (reqPath.startsWith(".")) {
      const tsCandidate = path.resolve(path.dirname(fullPath), `${reqPath}.ts`);
      if (fs.existsSync(tsCandidate)) {
        return loadTs(path.relative(root, tsCandidate));
      }
    }
    return baseRequire(reqPath);
  };

  cache.set(fullPath, mod.exports);
  const compiled = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  mod._compile(compiled, fullPath);
  return mod.exports;
}

const { EMPTY_FILTER } = loadTs("lib/media-filter.ts");
const {
  CURATOR_CATALOG_ID,
  CURATOR_COMPONENT_APIS,
  CURATOR_PLAYLIST_MAX_ITEMS,
  CURATOR_SURFACE_ID,
} = loadTs("lib/a2ui/schema.ts");
const { parseLocalCurationIntent } = loadTs("lib/a2ui/intent-parser.ts");
const { buildCuratorMessages, buildPlaylistUpdateMessages } = loadTs("lib/a2ui/builder.ts");
const { mergeReplayMessages, parseCuratorSnapshot } = loadTs("lib/a2ui/snapshot.ts");
const {
  MAX_CURATOR_HISTORY,
  curatorHistoryKey,
  parseCuratorHistory,
  recordCuratorHistory,
  removeCuratorHistoryItem,
} = loadTs("lib/a2ui/history.ts");

function createTestProcessor() {
  const catalog = new Catalog(CURATOR_CATALOG_ID, "0.9", CURATOR_COMPONENT_APIS, V09_SPEC_FUNCTIONS);
  return new MessageProcessor([catalog]);
}

const SAMPLE_ITEMS = [
  {
    id: "m1",
    title: "[4K] 아린 - Nonstop 직캠",
    memo: "인기가요",
    isExternal: false,
    thumbnailPath: null,
    sourceUrl: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    recordedAt: "2026-11-28T00:00:00.000Z",
    viewCount: 1500,
    durationSec: 215,
    width: 3840,
    height: 2160,
    isFavorite: true,
    watchState: "unwatched",
    person: { id: "p1", name: "아린", profileImage: null },
    tags: [{ tagId: "t1", tag: { name: "직캠" } }],
    markers: [],
    _count: { comments: 2 },
  },
];

test("로컬 한국어 의도 파서: 인물·태그·시청상태·즐겨찾기·정렬·화질·기간·플레이리스트·검색어 추출", () => {
  const result = parseLocalCurationIntent(
    "아린 #직캠 아직 안 본 즐겨찾기 4K 인기순 최근 7일 음방 플레이리스트 만들어줘",
    {
      knownPersons: ["아린", "유아"],
      knownTags: ["직캠", "라이브"],
    },
  );

  assert.equal(result.engine, "local");
  assert.equal(result.filter.person, "아린");
  assert.equal(result.filter.tag, "직캠");
  assert.equal(result.filter.watched, "unwatched");
  assert.equal(result.filter.fav, true);
  assert.equal(result.filter.res, "uhd");
  assert.equal(result.filter.sort, "viewCount_desc");
  assert.equal(result.filter.days, 7);
  assert.equal(result.filter.q, "음방");
  assert.equal(result.wantsPlaylistDraft, true);
  assert.ok(result.suggestedPlaylistName.includes("아린"));
});

test("로컬 한국어 의도 파서 경계 처리: Nonstop·로제 멜로디·기본 예시·NFD 한글 보존", () => {
  const nonstop = parseLocalCurationIntent("Nonstop 직캠 찾아줘", {
    knownPersons: ["아린"],
    knownTags: ["직캠"],
  });
  assert.equal(nonstop.filter.sort, "createdAt_desc");
  assert.equal(nonstop.filter.q, "Nonstop");

  const rose = parseLocalCurationIntent("로제 멜로디 영상", {
    knownPersons: ["아린"],
    knownTags: ["직캠"],
  });
  assert.equal(rose.filter.q, "로제 멜로디");

  const popularPrompt = parseLocalCurationIntent("조회수 높은 인기 영상 모아줘", {
    knownPersons: [],
    knownTags: [],
  });
  assert.equal(popularPrompt.filter.sort, "viewCount_desc");
  assert.equal(popularPrompt.filter.q, "");

  const uhdPrompt = parseLocalCurationIntent("4K 고화질 영상 찾아줘", {
    knownPersons: [],
    knownTags: [],
  });
  assert.equal(uhdPrompt.filter.res, "uhd");
  assert.equal(uhdPrompt.filter.q, "");

  const watchingPrompt = parseLocalCurationIntent("이어 보는 영상", {
    knownPersons: [],
    knownTags: [],
  });
  assert.equal(watchingPrompt.filter.watched, "watching");
  assert.equal(watchingPrompt.filter.q, "");

  const nfdPerson = parseLocalCurationIntent("아린 직캠", {
    knownPersons: ["아린".normalize("NFD")],
    knownTags: ["직캠"],
  });
  assert.equal(nfdPerson.filter.person, "아린");
  assert.equal(nfdPerson.filter.tag, "직캠");
  assert.equal(nfdPerson.filter.q, "");
});

test("무대 룩북 의도 및 구어체 질의 정리: 물음표·묶어서·보여줄래 제거", () => {
  const lookbookOnly = parseLocalCurationIntent("무대 룩북과 관련 영상을 묶어서 보여줄래 ?", {
    knownPersons: ["아린"],
    knownTags: ["직캠"],
  });
  assert.equal(lookbookOnly.mode, "lookbook");
  assert.equal(lookbookOnly.filter.q, "");
  assert.equal(lookbookOnly.filter.person, "");

  const lookbookPerson = parseLocalCurationIntent("아린 무대 룩북이랑 관련 영상 같이 보여줄래?", {
    knownPersons: ["아린"],
    knownTags: ["직캠"],
  });
  assert.equal(lookbookPerson.mode, "lookbook");
  assert.equal(lookbookPerson.filter.person, "아린");
  assert.equal(lookbookPerson.filter.q, "");

  const mediaQuestion = parseLocalCurationIntent("아린 직캠 보여줄래 ?", {
    knownPersons: ["아린"],
    knownTags: ["직캠"],
  });
  assert.equal(mediaQuestion.mode, "media");
  assert.equal(mediaQuestion.filter.person, "아린");
  assert.equal(mediaQuestion.filter.tag, "직캠");
  assert.equal(mediaQuestion.filter.q, "");
});

test("buildCuratorMessages(lookbook 모드): LookbookBundleList 및 0건 전환 칩 검증", () => {
  const processor = createTestProcessor();
  const nonEmpty = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: true,
    prompt: "무대 룩북과 관련 영상을 묶어서 보여줄래 ?",
    summary: "규칙 분석: 무대 룩북 · 관련 영상 묶음으로 구성했습니다.",
    engine: "local",
    mode: "lookbook",
    filter: { ...EMPTY_FILTER },
    total: 1,
    items: SAMPLE_ITEMS,
    lookbookEntries: [
      {
        outfitId: "o1",
        mediaId: "m1",
        timeSec: 42,
        description: "화이트 레이스 무대 의상",
        imageUrl: "/api/media/m1/outfits/o1",
        playAtHref: "/play/m1?t=42",
        products: [{ id: "pr1", category: "상의", brand: "브랜드A", product: "레이스 탑", status: "confirmed" }],
        media: SAMPLE_ITEMS[0],
        relatedMedia: SAMPLE_ITEMS,
      },
    ],
    playlistMediaIds: ["m1"],
    wantsPlaylistDraft: false,
    suggestedPlaylistName: "무대 룩북",
    topPersons: ["아린"],
    topTags: ["직캠"],
  });

  assert.deepEqual(processor.processMessagesWithErrors(nonEmpty), []);
  const surface = processor.getSurface(CURATOR_SURFACE_ID);
  assert.ok(surface.componentsModel.get("root").properties.children.includes("lookbook"));
  assert.equal(surface.dataModel.get("/lookbookEntries").length, 1);

  const emptyLookbook = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: false,
    prompt: "무대 룩북과 관련 영상을 묶어서 보여줄래 ?",
    summary: "규칙 분석: 무대 룩북 · 관련 영상 묶음으로 구성했습니다.",
    engine: "local",
    mode: "lookbook",
    filter: { ...EMPTY_FILTER },
    total: 0,
    items: [],
    lookbookEntries: [],
    playlistMediaIds: [],
    wantsPlaylistDraft: false,
    suggestedPlaylistName: "무대 룩북",
    topPersons: ["아린"],
    topTags: ["직캠"],
  });

  assert.deepEqual(processor.processMessagesWithErrors(emptyLookbook), []);
  const emptyChips = surface.dataModel.get("/filterChips");
  assert.ok(emptyChips.some(c => c.id === "switch-media-mode" && c.mode === "media"));

  processor.dispose();
});

test("A2UI 스냅샷 복원·세션 격리: 뒤로 가기 시 기존 서피스·플레이리스트 상태 복원 및 계정/시크릿 전환 시 차단", () => {
  const initial = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: true,
    prompt: "아린 직캠",
    summary: "규칙 분석: 아린 · #직캠",
    engine: "local",
    filter: { ...EMPTY_FILTER, person: "아린", tag: "직캠" },
    total: 1,
    items: SAMPLE_ITEMS,
    playlistMediaIds: ["m1"],
    wantsPlaylistDraft: true,
    suggestedPlaylistName: "아린 직캠",
    topPersons: ["아린"],
    topTags: ["직캠"],
  });

  const partialPlaylist = buildPlaylistUpdateMessages(CURATOR_SURFACE_ID, {
    status: "created",
    suggestedName: "아린 베스트",
    mediaIds: ["m1"],
    createdId: "pl-back",
    createdName: "아린 베스트",
    addedCount: 1,
    message: "저장 완료",
  });

  let replay = mergeReplayMessages([], initial, CURATOR_SURFACE_ID);
  replay = mergeReplayMessages(replay, partialPlaylist, CURATOR_SURFACE_ID);

  const raw = JSON.stringify({
    version: 1,
    sessionKey: "user-1:0",
    prompt: "아린 직캠",
    replayMessages: replay,
    protocolLog: initial,
    actionLog: [{ timestamp: "2026-12-08T00:00:00.000Z", name: "create_playlist", context: {} }],
    scrollY: 420,
  });

  // 다른 계정이나 시크릿 모드에서는 절대 복원되지 않아야 한다
  assert.equal(parseCuratorSnapshot(raw, "user-1:1"), null);
  assert.equal(parseCuratorSnapshot(raw, "guest"), null);

  const restored = parseCuratorSnapshot(raw, "user-1:0");
  assert.ok(restored);
  assert.equal(restored.prompt, "아린 직캠");
  assert.equal(restored.scrollY, 420);

  const freshProcessor = createTestProcessor();
  assert.deepEqual(freshProcessor.processMessagesWithErrors(restored.replayMessages), []);
  const restoredSurface = freshProcessor.getSurface(CURATOR_SURFACE_ID);
  assert.ok(restoredSurface);
  assert.equal(restoredSurface.dataModel.get("/summary/prompt"), "아린 직캠");
  assert.equal(restoredSurface.dataModel.get("/items")[0].id, "m1");
  assert.equal(restoredSurface.dataModel.get("/playlist/createdId"), "pl-back");

  freshProcessor.dispose();
});

test("질문 기록: 중복 상단 갱신·최대 개수 제한·개별 삭제·계정/시크릿 키 격리", () => {
  assert.notEqual(curatorHistoryKey("user1:0"), curatorHistoryKey("user1:1"));
  assert.notEqual(curatorHistoryKey("user1:0"), curatorHistoryKey("guest"));

  let history = [];
  for (let i = 1; i <= 25; i++) {
    history = recordCuratorHistory(history, { prompt: `질문 ${i}`, mode: i % 2 === 0 ? "lookbook" : "media", total: i });
  }
  assert.equal(history.length, MAX_CURATOR_HISTORY);
  assert.equal(history[0].prompt, "질문 25");

  // 동일 질문(공백/NFD 차이 포함)을 다시 실행하면 중복 없이 맨 위로 갱신된다
  history = recordCuratorHistory(history, { prompt: "질문   10", mode: "lookbook", total: 99 });
  assert.equal(history.length, MAX_CURATOR_HISTORY);
  assert.equal(history[0].prompt, "질문 10");
  assert.equal(history[0].total, 99);
  assert.equal(history[0].mode, "lookbook");
  assert.equal(history.filter(item => item.prompt === "질문 10").length, 1);

  const parsed = parseCuratorHistory(JSON.stringify(history));
  assert.equal(parsed.length, MAX_CURATOR_HISTORY);
  assert.deepEqual(parseCuratorHistory("invalid json"), []);

  const removed = removeCuratorHistoryItem(parsed, parsed[0].id);
  assert.equal(removed.length, MAX_CURATOR_HISTORY - 1);
  assert.equal(removed.some(item => item.prompt === "질문 10"), false);
});

test("buildCuratorMessages: 실제 A2UI v0.9 MessageProcessor 검증 통과 및 서피스 데이터·prompt 바인딩 반영", () => {
  const processor = createTestProcessor();
  const messages = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: true,
    prompt: "아린 4K 직캠",
    summary: "규칙 분석: 아린 · #직캠 기준",
    engine: "local",
    filter: { ...EMPTY_FILTER, person: "아린", tag: "직캠" },
    total: 1,
    items: SAMPLE_ITEMS,
    playlistMediaIds: Array.from({ length: 120 }, (_, i) => `m${i}`),
    wantsPlaylistDraft: false,
    suggestedPlaylistName: "아린 · #직캠",
    topPersons: ["아린", "유아"],
    topTags: ["직캠", "라이브"],
    isLoggedIn: true,
  });

  const errors = processor.processMessagesWithErrors(messages);
  assert.deepEqual(errors, []);

  const surface = processor.getSurface(CURATOR_SURFACE_ID);
  assert.ok(surface, "서피스가 생성되어야 한다");
  assert.equal(surface.items?.length ?? surface.dataModel.get("/items").length, 1);
  assert.equal(surface.dataModel.get("/items")[0].id, "m1");
  assert.equal(surface.dataModel.get("/playlist").mediaIds.length, CURATOR_PLAYLIST_MAX_ITEMS);
  assert.equal(surface.dataModel.get("/summary").engine, "local");
  assert.deepEqual(surface.componentsModel.get("filters").properties.prompt, { path: "/summary/prompt" });

  processor.dispose();
});

test("buildCuratorMessages: 비로그인 시 개인 필터 칩 숨김 및 로그인 안내 요약", () => {
  const processor = createTestProcessor();
  const messages = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: true,
    prompt: "아직 안 본 영상",
    summary: "규칙 분석: 안 본 영상 기준",
    engine: "local",
    filter: { ...EMPTY_FILTER, watched: "unwatched" },
    total: 0,
    items: [],
    playlistMediaIds: [],
    wantsPlaylistDraft: false,
    suggestedPlaylistName: "안 본 영상",
    topPersons: ["아린"],
    topTags: ["직캠"],
    isLoggedIn: false,
  });

  assert.deepEqual(processor.processMessagesWithErrors(messages), []);
  const surface = processor.getSurface(CURATOR_SURFACE_ID);
  assert.ok(surface.dataModel.get("/summary/summary").includes("로그인 후 사용할 수 있습니다"));

  const loggedOutWithResults = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: false,
    prompt: "아린",
    summary: "규칙 분석",
    engine: "local",
    filter: { ...EMPTY_FILTER, person: "아린" },
    total: 1,
    items: SAMPLE_ITEMS,
    playlistMediaIds: ["m1"],
    wantsPlaylistDraft: false,
    suggestedPlaylistName: "아린",
    topPersons: ["아린"],
    topTags: ["직캠"],
    isLoggedIn: false,
  });
  assert.deepEqual(processor.processMessagesWithErrors(loggedOutWithResults), []);
  const chips = surface.dataModel.get("/filterChips");
  assert.equal(chips.some(c => c.id === "toggle-unwatched" || c.id === "toggle-fav"), false);

  processor.dispose();
});

test("buildCuratorMessages(0건 결과): 완화 칩과 요약/필터만 포함한 유효 A2UI 서피스 생성", () => {
  const processor = createTestProcessor();
  const messages = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: true,
    prompt: "없는 영상",
    summary: "규칙 분석: 4K 기준",
    engine: "local",
    filter: { ...EMPTY_FILTER, res: "uhd", q: "없는키워드" },
    total: 0,
    items: [],
    playlistMediaIds: [],
    wantsPlaylistDraft: false,
    suggestedPlaylistName: "없는 영상 모음",
    topPersons: ["아린"],
    topTags: ["직캠"],
  });

  const errors = processor.processMessagesWithErrors(messages);
  assert.deepEqual(errors, []);

  const surface = processor.getSurface(CURATOR_SURFACE_ID);
  const root = surface.componentsModel.get("root");
  assert.deepEqual(root.properties.children, ["summary", "filters"]);
  const chips = surface.dataModel.get("/filterChips");
  assert.ok(chips.some(c => c.id === "relax-res"));
  assert.ok(chips.some(c => c.id === "reset-all"));

  processor.dispose();
});

test("buildPlaylistUpdateMessages: 기존 서피스의 /playlist 상태만 오류 없이 갱신", () => {
  const processor = createTestProcessor();
  const initial = buildCuratorMessages({
    surfaceId: CURATOR_SURFACE_ID,
    includeCreateSurface: true,
    prompt: "아린",
    summary: "규칙 분석",
    engine: "local",
    filter: { ...EMPTY_FILTER, person: "아린" },
    total: 1,
    items: SAMPLE_ITEMS,
    playlistMediaIds: ["m1"],
    wantsPlaylistDraft: true,
    suggestedPlaylistName: "아린 모음",
    topPersons: ["아린"],
    topTags: [],
  });
  assert.deepEqual(processor.processMessagesWithErrors(initial), []);

  const loginMsg = buildPlaylistUpdateMessages(CURATOR_SURFACE_ID, {
    status: "login_required",
    suggestedName: "아린 모음",
    mediaIds: ["m1"],
    message: "로그인이 필요합니다.",
  });
  assert.deepEqual(processor.processMessagesWithErrors(loginMsg), []);
  assert.equal(processor.getSurface(CURATOR_SURFACE_ID).dataModel.get("/playlist/status"), "login_required");

  const createdMsg = buildPlaylistUpdateMessages(CURATOR_SURFACE_ID, {
    status: "created",
    suggestedName: "아린 베스트",
    mediaIds: ["m1"],
    createdId: "pl-1",
    createdName: "아린 베스트",
    addedCount: 1,
    message: "저장 완료",
  });
  assert.deepEqual(processor.processMessagesWithErrors(createdMsg), []);
  assert.equal(processor.getSurface(CURATOR_SURFACE_ID).dataModel.get("/playlist/createdId"), "pl-1");

  processor.dispose();
});
