const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { questRank, collectionPage } = modules()("lib/quest-journal.ts");

test("모험 수첩은 시청과 즐겨찾기 기록에서 현재 레벨과 남은 진행도를 계산한다", () => {
  assert.deepEqual(questRank({ completed: 0, favorites: 0 }), { level: 1, title: "새내기 모험가", xp: 0, progress: 0 });
  assert.equal(questRank({ completed: 9, favorites: 1 }).progress, 95);
  assert.deepEqual(questRank({ completed: 9, favorites: 2 }), { level: 2, title: "숲의 정찰대원", xp: 100, progress: 0 });
  assert.equal(questRank({ completed: 40, favorites: 0 }).title, "달빛 기사");
  assert.equal(questRank({ completed: 90, favorites: 0 }).title, "왕국의 수호자");
  assert.equal(questRank({ completed: 190, favorites: 0 }).title, "별빛의 용사");
});

function setup(user) {
  const calls = [];
  const counter = (value) => async ({ where }) => { calls.push(where); return value; };
  const { GET } = modules({
    "@/lib/api-auth": { getSessionUser: async () => user, unauthorized: () => new Response(null, { status: 401 }) },
    "@/lib/prisma": { prisma: { watchProgress: { count: counter(5) }, favorite: { count: counter(2) } } },
  })("app/api/quest-journal/route.ts");
  return { calls, GET };
}

test("로그인하지 않은 요청은 기록을 조회하지 않는다", async () => {
  const { GET, calls } = setup(null);
  assert.equal((await GET()).status, 401);
  assert.equal(calls.length, 0);
});

test("완료·즐겨찾기 집계는 현재 계정의 영상 공개 범위를 모두 따른다", async () => {
  for (const secretMode of [false, true]) {
    const { calls, GET } = setup({ id: "me", role: "USER", secretMode });
    const res = await GET();
    assert.deepEqual(await res.json(), { completed: 5, favorites: 2 });
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    const privacy = secretMode ? { OR: [{ isHidden: false }, { userId: "me" }] } : { isHidden: false };
    const scope = { userId: "me", media: { AND: [{ deletedAt: null }, privacy] } };
    assert.deepEqual(calls, [{ ...scope, completed: true }, scope]);
  }
});

for (const [mode, slots, cost] of [["dragonball", 7, 4], ["chiikawa", 5, 3]]) {
  test(mode + " 수집판은 완성된 상태를 보여 주고 다음 점수에서 새 판을 시작한다", () => {
    const read = (completed, favorites) => collectionPage(mode, { completed, favorites });
    assert.equal(read(0, 0).remaining, cost);
    assert.equal(read(1, cost - 2).collected, 1);
    const full = slots * cost;
    assert.deepEqual(read(slots, full - 2 * slots), { slots, cost, total: full, page: 1, collected: slots, remaining: 0 });
    assert.equal(read(0, full + 1).page, 2);
    assert.equal(read(0, full + 1).remaining, cost - 1);
    assert.equal(read(0, full - 1).collected, slots - 1);
  });
}

test("수집판은 완성 보상과 실제 보관함 바로가기를 함께 표시한다", () => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const Journal = modules({ "next/link": "a", "./Icon": () => null })("components/CollectionJournal.tsx").default;
  for (const [mode, completed, favorites, slots, title] of [
    ["dragonball", 12, 4, 7, "신룡"], ["chiikawa", 7, 1, 5, "간식 시간"],
  ]) {
    const html = renderToStaticMarkup(React.createElement(Journal, { mode, counts: { completed, favorites } }));
    assert.ok(html.includes(title) && html.includes('data-complete="true"'));
    assert.equal(html.match(/data-filled="true"/g)?.length, slots);
    assert.ok(html.includes("/library?fav=1") && html.includes("/stats"));
  }
});
