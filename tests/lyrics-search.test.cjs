/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");

function modules(stubs = {}) {
  const cache = new Map();
  const load = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.paths = module.paths;
    mod.require = request => {
      if (Object.hasOwn(stubs, request)) return stubs[request];
      if (request.startsWith("@/")) return load(path.resolve(root, request.slice(2) + ".ts"));
      return require(request);
    };
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
    return mod.exports;
  };
  return file => load(path.resolve(root, file));
}

function setup(t, responder) {
  const original = global.fetch;
  global.fetch = responder;
  t.after(() => { global.fetch = original; });
  return modules();
}

const record = (id, overrides = {}) => ({ id, trackName: "테스트 곡", artistName: "테스트 가수", albumName: "테스트 앨범", duration: 180, instrumental: false, syncedLyrics: "[00:01.00]테스트 가사", plainLyrics: "일반 테스트 가사", ...overrides });

test("직캠 제목에서 검색어 제안, 곡명 안의 아포스트로피 보존", () => {
  const { suggestLyricsQuery } = modules()("lib/lyrics-search-shared.ts");
  assert.equal(suggestLyricsQuery("2026-05-05 가수 'It's Me' @ 공연 4K"), "It's Me");
  assert.equal(suggestLyricsQuery("가수 ‘It’s Me’ Live"), "It’s Me");
  assert.equal(suggestLyricsQuery('가수 "테스트 곡" 직캠'), "테스트 곡");
  assert.equal(suggestLyricsQuery("[4K60P] 2026-05-05 가수 테스트 곡 직캠_2160p"), "가수 테스트 곡");
  assert.ok(suggestLyricsQuery("가".repeat(300)).length <= 200);
});

test("외부 검색어 인코딩·클라이언트 식별·시간 가사 우선·중복과 반주 제외", async t => {
  let request;
  const load = setup(t, async (url, options) => {
    request = { url, options };
    return Response.json([record(1, { syncedLyrics: null }), record(2), record(2), record(3, { instrumental: true }), record(4, { syncedLyrics: "[00:99]잘못된 가사" }), record(5, { syncedLyrics: "시간 없음", plainLyrics: "정상 일반 가사" }), record(6, { syncedLyrics: null, plainLyrics: null }), record(-1)]);
  });
  const results = await load("lib/lyrics-search.ts").searchLyrics("  곡명 & 가수  ");
  assert.equal(request.url.origin, "https://lrclib.net");
  assert.equal(request.url.pathname, "/api/search");
  assert.equal(request.url.searchParams.get("q"), "곡명 & 가수");
  assert.match(request.options.headers["Lrclib-Client"], /MediaArchive.*http/);
  assert.equal(request.options.cache, "no-store");
  assert.deepEqual(results.map(r => r.id), [2, 1, 4, 5]);
  assert.equal(results[0].timed, true);
  assert.equal(results[2].lyrics, "일반 테스트 가사");
  assert.equal(results[3].lyrics, "정상 일반 가사");
});

test("빈 검색·긴 검색·제어 문자는 외부 요청 전에 거절", async t => {
  const { searchLyrics } = setup(t, () => { throw new Error("Unexpected request"); })("lib/lyrics-search.ts");
  for (const value of ["", "  ", "가".repeat(201), "곡\u0000명", "곡\n명"]) await assert.rejects(searchLyrics(value), { status: 400 });
});

test("외부 요청은 동시에 실행되지 않고 300ms 간격을 둔다", async t => {
  let active = 0, maximum = 0;
  const starts = [];
  const { searchLyrics } = setup(t, async () => {
    active++; maximum = Math.max(maximum, active); starts.push(Date.now());
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    return Response.json([]);
  })("lib/lyrics-search.ts");
  assert.deepEqual(await Promise.all([searchLyrics("곡 A"), searchLyrics("곡 B")]), [[], []]);
  assert.equal(maximum, 1);
  assert.ok(starts[1] - starts[0] >= 290);
});

test("429 비JSON 응답과 Retry-After를 처리하고 제한 동안 재호출하지 않는다", async t => {
  let calls = 0;
  const { searchLyrics } = setup(t, async () => { calls++; return new Response("Too many requests", { status: 429, headers: { "Retry-After": "60" } }); })("lib/lyrics-search.ts");
  await assert.rejects(searchLyrics("테스트"), { status: 429, retryAfter: 60 });
  await assert.rejects(searchLyrics("다른 곡"), error => error.status === 429 && error.retryAfter > 0);
  assert.equal(calls, 1);
});

test("503 날짜형 Retry-After·잘못된 JSON·연결 실패를 사용자 오류로 변환", async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async () => new Response("Unavailable", { status: 503, headers: { "Retry-After": new Date(Date.now() + 30_000).toUTCString() } });
  await assert.rejects(modules()("lib/lyrics-search.ts").searchLyrics("테스트"), error => error.status === 503 && error.retryAfter >= 29);
  global.fetch = async () => new Response("not json");
  await assert.rejects(modules()("lib/lyrics-search.ts").searchLyrics("테스트"), { status: 502 });
  global.fetch = async () => { throw new Error("network failure"); };
  await assert.rejects(modules()("lib/lyrics-search.ts").searchLyrics("테스트"), { status: 504 });
  global.fetch = async () => Response.json({ unexpected: true });
  await assert.rejects(modules()("lib/lyrics-search.ts").searchLyrics("테스트"), { status: 502 });
});

test("API 인증·입력 오류·빈 결과·검색 결과·Retry-After와 비공개 캐시", async t => {
  let user = null;
  const load = modules({ "@/lib/api-auth": { getSessionUser: async () => user, unauthorized: () => Response.json({ error: "로그인이 필요합니다" }, { status: 401 }) } });
  const api = load("app/api/lyrics/search/route.ts");
  const original = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls++; return Response.json([record(1)]); };
  t.after(() => { global.fetch = original; });
  const req = q => new Request(`http://local/api/lyrics/search?q=${encodeURIComponent(q)}`);
  assert.equal((await api.GET(req("테스트"))).status, 401);
  assert.equal(calls, 0);
  user = { id: "owner" };
  assert.equal((await api.GET(req(""))).status, 400);
  assert.equal(calls, 0);
  const response = await api.GET(req("테스트"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.equal((await response.json()).results[0].timed, true);
  global.fetch = async () => Response.json([]);
  assert.deepEqual(await (await api.GET(req("없는 곡"))).json(), { results: [] });
  global.fetch = async () => new Response("Limited", { status: 429, headers: { "Retry-After": "30" } });
  const limited = await api.GET(req("테스트"));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "30");
  assert.equal((await limited.json()).retryAfter, 30);
});
