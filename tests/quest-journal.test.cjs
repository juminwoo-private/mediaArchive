const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { questRank } = modules()("lib/quest-journal.ts");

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
