const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    dump: () => Object.fromEntries(data),
  };
}

function withStorage(local, session, run) {
  const prevLocal = globalThis.localStorage;
  const prevSession = globalThis.sessionStorage;
  globalThis.localStorage = local;
  globalThis.sessionStorage = session;
  try { return run(); } finally {
    globalThis.localStorage = prevLocal;
    globalThis.sessionStorage = prevSession;
  }
}

const load = () => modules({})("lib/play-order.ts");

test("재생 순서는 내 파일·유튜브 플레이어가 player-prefs 한 곳을 같이 쓴다", () => {
  const { loadPlayMode, savePlayMode } = load();

  // 저장한 적 없으면 순차, 예전 자동 재생 끔(autoNext=false)이면 멈춤
  withStorage(memoryStorage(), memoryStorage(), () => assert.equal(loadPlayMode(), "sequential"));
  withStorage(memoryStorage({ "player-prefs": JSON.stringify({ autoNext: false }) }), memoryStorage(), () => assert.equal(loadPlayMode(), "off"));

  // 예전 유튜브 플레이어 칸만 있으면 그 값을 쓰고, 저장하면 한 칸으로 합치며 다른 설정은 그대로 둔다
  const local = memoryStorage({
    "player-prefs": JSON.stringify({ speed: 1.5 }),
    "media-archive-external-play-mode": "repeat",
  });
  withStorage(local, memoryStorage(), () => {
    assert.equal(loadPlayMode(), "repeat");
    savePlayMode("shuffle");
    assert.equal(loadPlayMode(), "shuffle");
  });
  assert.deepEqual(JSON.parse(local.dump()["player-prefs"]), { speed: 1.5, playMode: "shuffle" });
  assert.equal(local.dump()["media-archive-external-play-mode"], undefined);

  // player-prefs 값이 있으면 예전 유튜브 칸보다 먼저
  withStorage(memoryStorage({ "player-prefs": JSON.stringify({ playMode: "off" }), "media-archive-external-play-mode": "repeat" }), memoryStorage(), () => assert.equal(loadPlayMode(), "off"));
});

test("랜덤 재생은 지금 영상을 빼고 이번 탭에서 안 본 영상부터 고른다", () => {
  const { pickShuffleItem, markPlayed } = load();
  const items = ["a", "b", "c"].map(id => ({ id, title: id }));
  withStorage(memoryStorage(), memoryStorage(), () => {
    markPlayed("?q=x", "a");
    markPlayed("?q=x", "b");
    for (let i = 0; i < 20; i++) assert.equal(pickShuffleItem(items, "a", "?q=x").id, "c");
    // 다 봤으면 다시 섞되 지금 영상은 고르지 않는다
    markPlayed("?q=x", "c");
    for (let i = 0; i < 20; i++) assert.notEqual(pickShuffleItem(items, "c", "?q=x").id, "c");
    assert.equal(pickShuffleItem([{ id: "a", title: "a" }], "a", "?q=x"), null);
  });
});

test("작은 창 다음·이전: 목록 끝이면 반대쪽 끝, 영상이 하나뿐인 목록이면 전체 목록에서 찾는다", async () => {
  const { findQueueStep, isSingleItemList } = load();
  const item = (id, extra = {}) => ({ id, title: id, ...extra });
  const window = (listQuery, items, extra = {}) => ({ listQuery, items, hasPrevBeyond: false, hasNextBeyond: false, total: items.length, ...extra });
  const lists = {
    "": window("", [item("a"), item("k"), item("b", { externalKind: "external-page" }), item("c")]),
    "?person=solo": window("?person=solo", [item("k")]),
  };
  const calls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const params = new URL(url, "http://x").searchParams;
    calls.push(params.get("listQuery"));
    const queue = lists[params.get("listQuery")];
    return { ok: Boolean(queue), json: async () => queue };
  };
  const pickable = it => (it.externalKind === "external-page" ? null : it.id);
  try {
    assert.equal(isSingleItemList(lists["?person=solo"]), true);
    assert.equal(isSingleItemList(window("", [item("k")])), false, "전체 목록은 하나여도 넓힐 곳이 없다");
    assert.equal(isSingleItemList({ ...lists["?person=solo"], hasNextBeyond: true }), false);

    // 영상 1개인 가수 목록 → 전체 목록의 앞뒤
    calls.length = 0;
    assert.equal(await findQueueStep("?person=solo", "k", "next", pickable), "c", "못 트는 외부 사이트(b)는 건너뜀");
    assert.deepEqual(calls, ["?person=solo", ""]);
    assert.equal(await findQueueStep("?person=solo", "k", "prev", pickable), "a");
    // 전체 목록 끝 → 처음, 처음 → 끝
    assert.equal(await findQueueStep("", "c", "next", pickable), "a");
    assert.equal(await findQueueStep("", "a", "prev", pickable), "c");
    // 앞으로 남은 것이 모두 못 트는 영상이면 처음부터
    assert.equal(await findQueueStep("", "k", "next", it => (it.id === "a" ? "a" : null)), "a");
    // 목록에 없는 영상이면 아무것도 안 함
    assert.equal(await findQueueStep("", "zzz", "next", pickable), null);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("랜덤 재생을 미리 골라 두어도 한 바퀴를 다 들으면 기록을 새로 시작한다", () => {
  const { markPlayed, pickShuffleItem, startShuffleRound } = load();
  const items = ["a", "b", "c"].map(id => ({ id }));
  const session = memoryStorage();
  const played = () => JSON.parse(session.dump()["player-shuffle-played:q"]);
  withStorage(memoryStorage(), session, () => {
    ["a", "b", "c"].forEach(id => markPlayed("q", id));
    // 미리 고르기만 할 때는 기록을 지우지 않는다
    const next = pickShuffleItem(items, "c", "q", { persist: false });
    assert.deepEqual(played(), ["a", "b", "c"]);
    // 이미 들은 곡으로 넘어가면 새 바퀴다
    startShuffleRound("q", "c", next.id);
    assert.deepEqual(played(), ["c"]);
    // 새 바퀴에서 아직 안 들은 곡으로 넘어갈 때는 그대로 둔다
    startShuffleRound("q", "c", next.id);
    markPlayed("q", next.id);
    assert.deepEqual(played(), ["c", next.id]);
  });
});
