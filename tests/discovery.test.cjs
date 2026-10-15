const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const os = require("node:os");
const { PrismaClient } = require("@prisma/client");

// 새 모듈만 메모리에서 변환한다. DB나 외부 네트워크를 사용하지 않는다.
function loadModules(stubs = {}, mockQuota = true) {
  const cache = new Map();
  const quota = { day: "2026-10-03", resetTimezone: "America/Los_Angeles", gemini: { limit: 10, used: 0, remaining: 10, providerBlocked: false, available: true }, youtube: { limit: 100, used: 0, remaining: 100, providerBlocked: false, available: true } };
  const quotaStub = { discoveryQuota: async () => quota, reserveDiscoveryQuota: async () => {}, blockDiscoveryQuota: async () => {}, DiscoveryQuotaError: class extends Error {} };
  const load = filename => {
    if (mockQuota && filename.endsWith(path.join("lib", "discovery-quota.ts"))) return quotaStub;
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.filename = filename;
    mod.paths = module.paths;
    mod.require = request => {
      if (Object.hasOwn(stubs, request)) return stubs[request];
      if (request.startsWith(".")) return load(path.resolve(path.dirname(filename), request + ".ts"));
      if (request.startsWith("@/")) return load(path.resolve(__dirname, "..", request.slice(2) + ".ts"));
      return require(request);
    };
    const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    mod._compile(compiled, filename);
    return mod.exports;
  };
  return file => load(path.resolve(__dirname, "..", file));
}

function setup(t, responder) {
  const keys = ["YOUTUBE_API_KEY", "GEMINI_API_KEY", "GEMINI_SUMMARY_MODEL", "GEMINI_FREE_DAILY_LIMIT", "YOUTUBE_FREE_DAILY_LIMIT"];
  const env = keys.map(key => [key, process.env[key]]);
  const originalFetch = global.fetch;
  const originalNow = Date.now;
  process.env.YOUTUBE_API_KEY = "private-youtube-test-key";
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_SUMMARY_MODEL;
  delete process.env.GEMINI_FREE_DAILY_LIMIT;
  delete process.env.YOUTUBE_FREE_DAILY_LIMIT;
  global.fetch = responder ?? (() => { throw new Error("Unexpected external request"); });
  t.after(() => {
    global.fetch = originalFetch;
    Date.now = originalNow;
    for (const [key, value] of env) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  return loadModules();
}

const query = { person: "아이유", keywords: "라이브", period: "30" };
const video = (id = "abcdefgh001", changes = {}) => ({
  id, snippet: { title: "아이유 라이브", description: "아이유 콘서트 공연 소개입니다.", channelTitle: "공식 채널", publishedAt: new Date(Date.now() - 86400_000).toISOString(), liveBroadcastContent: "none", thumbnails: { medium: { url: "https://i.ytimg.com/vi/abcdefgh001/mqdefault.jpg" } } },
  statistics: { viewCount: "12345" }, contentDetails: { duration: "PT1H2M3S" }, ...changes,
});
const json = (body, status = 200) => Response.json(body, { status });
function youtubeMock(videos, calls) {
  return async (url, options) => {
    const parsed = new URL(url);
    calls?.push({ url: parsed, options });
    if (parsed.pathname.endsWith("/search")) return json({ items: videos.map(v => ({ id: { videoId: v.id } })) });
    if (parsed.pathname.endsWith("/videos")) return json({ items: videos });
    throw new Error("Unexpected URL");
  };
}

test("검색어 정규화와 잘못된 입력 거절", t => {
  const load = setup(t);
  const { parseDiscoveryQuery } = load("lib/discovery.ts");
  assert.deepEqual(parseDiscoveryQuery({ person: "  아이유  ", keywords: "  라이브   공연 ", period: "all" }), { person: "아이유", keywords: "라이브 공연", period: "all" });
  for (const invalid of [null, {}, { ...query, person: " " }, { ...query, person: "가".repeat(81) }, { ...query, keywords: {} }, { ...query, period: "7" }, { ...query, person: "아이유\u0000" }]) {
    assert.throws(() => parseDiscoveryQuery(invalid), { status: 400 });
  }
});

test("조회수 정렬·기간·관련성·생방송·중복 제외와 Top 10", t => {
  const load = setup(t);
  const { rankDiscoveryVideos } = load("lib/discovery.ts");
  const now = new Date();
  const items = Array.from({ length: 12 }, (_, i) => video(`abcdefgh${String(i).padStart(3, "0")}`, { statistics: { viewCount: String(i + 1) } }));
  const unrelated = video("unrelated01"); unrelated.snippet.title = "다른 인물"; unrelated.snippet.description = "해당 없음";
  const live = video("livevideo01"); live.snippet.liveBroadcastContent = "live";
  const old = video("oldvideo001"); old.snippet.publishedAt = new Date(now.getTime() - 40 * 86400_000).toISOString();
  const noViews = video("noviews0001", { statistics: {} });
  const future = video("futurevid01"); future.snippet.publishedAt = new Date(now.getTime() + 86400_000).toISOString();
  const ranked = rankDiscoveryVideos([...items, items[11], unrelated, live, old, noViews, future], query, now);
  assert.equal(ranked.length, 10);
  assert.equal(new Set(ranked.map(v => v.id)).size, 10);
  assert.equal(ranked[0].externalViewCount, 12);
  assert.equal(ranked[0].durationSec, 3723);
  assert.equal(ranked[9].externalViewCount, 3);
  assert.equal(rankDiscoveryVideos([old], { ...query, period: "all" }, now).length, 1);
  assert.equal(rankDiscoveryVideos([video("bad-id")], query, now).length, 0);
});

test("설명 발췌와 Markdown은 근거·검색 시각·링크를 포함하고 HTML을 이스케이프", t => {
  const load = setup(t);
  const { descriptionExcerpt, rankDiscoveryVideos } = load("lib/discovery.ts");
  const { discoveryMarkdown } = load("lib/discovery-shared.ts");
  assert.equal(descriptionExcerpt("공연\n https://example.com/test  소개").text, "공연 소개");
  const items = rankDiscoveryVideos([video()], query, new Date());
  items[0].title = "아이유 <script>test</script>";
  const markdown = discoveryMarkdown({ searchId: "x", query, searchedAt: "2026-10-03T01:00:00Z", candidateCount: 1, items, aiEnabled: false });
  assert.match(markdown, /검색 결과 기준 Top 1/);
  assert.match(markdown, /2026-10-03T01:00:00Z/);
  assert.match(markdown, /영상 설명 원문 발췌/);
  assert.match(markdown, /https:\/\/www.youtube.com\/watch\?v=abcdefgh001/);
  assert.ok(!markdown.includes("<script>"));
});

test("키가 없으면 외부 호출 없이 503 안내", async t => {
  const load = setup(t);
  delete process.env.YOUTUBE_API_KEY;
  const core = load("lib/discovery.ts");
  assert.deepEqual(core.discoveryStatus(), { youtubeConfigured: false, aiConfigured: false });
  await assert.rejects(core.searchDiscovery(query, "user"), { status: 503 });
});

test("YouTube 검색 조건·상세 정보 조회·검색 캐시와 사용자별 검색 ID", async t => {
  const calls = [];
  const load = setup(t, youtubeMock([video()], calls));
  const core = load("lib/discovery.ts");
  const first = await core.searchDiscovery(query, "user1");
  const second = await core.searchDiscovery(query, "user2");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("q"), "아이유 라이브");
  assert.equal(calls[0].url.searchParams.get("order"), "viewCount");
  assert.equal(calls[0].url.searchParams.get("maxResults"), "50");
  assert.ok(calls[0].url.searchParams.has("publishedAfter"));
  assert.match(calls[1].url.searchParams.get("part"), /statistics/);
  assert.notEqual(first.searchId, second.searchId);
  assert.ok(!JSON.stringify(first).includes("private-youtube-test-key"));
  await assert.rejects(core.summarizeDiscovery(first.searchId, first.items[0].id, "user2"), { status: 410 });
  await assert.rejects(core.summarizeDiscovery(first.searchId, "abcdefgh999", "user1"), { status: 404 });
  assert.equal((await core.summarizeDiscovery(second.searchId, second.items[0].id, "user2")).source, "description");
});

test("동시 동일 검색은 외부 요청을 합친다", async t => {
  const calls = [];
  const load = setup(t, youtubeMock([video()], calls));
  const core = load("lib/discovery.ts");
  const [a, b] = await Promise.all([core.searchDiscovery(query, "u1"), core.searchDiscovery(query, "u2")]);
  assert.equal(calls.length, 2);
  assert.notEqual(a.searchId, b.searchId);
});

test("빈 검색 결과는 상세 조회 없이 실제 0개를 반환", async t => {
  const calls = [];
  const load = setup(t, youtubeMock([], calls));
  const result = await load("lib/discovery.ts").searchDiscovery(query, "u");
  assert.equal(calls.length, 1);
  assert.equal(result.items.length, 0);
  assert.equal(result.candidateCount, 0);
});

test("YouTube 할당량·연결 오류는 비밀값 없이 안내", async t => {
  const load = setup(t, async () => json({ error: { message: "private-youtube-test-key", errors: [{ reason: "quotaExceeded" }] } }, 403));
  await assert.rejects(load("lib/discovery.ts").searchDiscovery(query, "u"), error => error.status === 502 && error.message.includes("할당량") && !error.message.includes("private"));
  global.fetch = async () => { throw new Error("private-youtube-test-key"); };
  await assert.rejects(loadModules()("lib/discovery.ts").searchDiscovery(query, "u"), error => error.status === 502 && !error.message.includes("private"));
});

test("YouTube 키 제한·API 미활성화·잘못된 키 오류는 원인별 안내하고 비밀값을 숨긴다", async t => {
  setup(t);
  for (const [reason, expected] of [
    ["API_KEY_SERVICE_BLOCKED", /API 제한에 YouTube Data API v3/],
    ["SERVICE_DISABLED", /활성화되지/],
    ["accessNotConfigured", /활성화되지/],
    ["API_KEY_INVALID", /유효하지/],
    ["keyInvalid", /유효하지/],
    ["API_KEY_HTTP_REFERRER_BLOCKED", /애플리케이션 제한/],
    ["API_KEY_IP_ADDRESS_BLOCKED", /서버의 외부 IP/],
    ["ipRefererBlocked", /애플리케이션 제한/],
    ["private-youtube-test-key", /HTTP 403/],
  ]) {
    global.fetch = async () => json({ error: { message: "private-youtube-test-key", errors: [{ reason: "forbidden" }], details: [{ reason }] } }, 403);
    await assert.rejects(loadModules()("lib/discovery.ts").searchDiscovery(query, "u"), error => {
      assert.equal(error.status, 502);
      assert.match(error.message, expected);
      assert.ok(!error.message.includes("private-youtube-test-key"));
      return true;
    });
  }
  global.fetch = async () => json({ error: { errors: [{ reason: "accessNotConfigured" }] } }, 403);
  await assert.rejects(loadModules()("lib/discovery.ts").searchDiscovery(query, "u"), /활성화되지/);
  global.fetch = async () => new Response("not JSON", { status: 503 });
  await assert.rejects(loadModules()("lib/discovery.ts").searchDiscovery(query, "u"), /HTTP 503/);
});

test("한국어 AI 요약 요청 형식·성공 캐시·동시 호출 합치기", async t => {
  const provider = youtubeMock([video()]);
  let aiCalls = 0;
  const load = setup(t, async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      aiCalls++;
      const body = JSON.parse(options.body);
      assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent");
      assert.equal(options.headers["x-goog-api-key"], "private-ai-test-key");
      assert.ok(!String(url).includes("private-ai-test-key"));
      assert.equal(body.generationConfig.maxOutputTokens, 350);
      assert.match(body.systemInstruction.parts[0].text, /실제 영상을/);
      assert.equal(JSON.parse(body.contents[0].parts[0].text).title, "아이유 라이브");
      return json({ candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "비공개 사고" }, { text: "아이유 콘서트 공연을 소개하는 영상입니다." }] } }] });
    }
    return provider(url, options);
  });
  process.env.GEMINI_API_KEY = "private-ai-test-key";
  const core = load("lib/discovery.ts");
  const found = await core.searchDiscovery(query, "u");
  const args = [found.searchId, found.items[0].id, "u"];
  const [a, b] = await Promise.all([core.summarizeDiscovery(...args), core.summarizeDiscovery(...args)]);
  assert.equal(a.source, "ai-description");
  assert.deepEqual(a, b);
  assert.deepEqual(await core.summarizeDiscovery(...args), a);
  assert.equal(aiCalls, 1);
  assert.ok(!JSON.stringify(a).includes("private"));
  assert.ok(!a.text.includes("비공개 사고"));
});

test("요약 실패는 설명을 유지하며 재시도 가능", async t => {
  const provider = youtubeMock([video()]);
  let aiCalls = 0;
  const load = setup(t, async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      aiCalls++;
      return aiCalls === 1 ? json({ error: "private-ai-test-key" }, 500) : json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "공연 소개입니다." }] } }] });
    }
    return provider(url, options);
  });
  process.env.GEMINI_API_KEY = "private-ai-test-key";
  const core = load("lib/discovery.ts");
  const result = await core.searchDiscovery(query, "u");
  const first = await core.summarizeDiscovery(result.searchId, result.items[0].id, "u");
  assert.equal(first.source, "description");
  assert.match(first.notice, /다시 시도/);
  assert.ok(!first.notice.includes("private"));
  assert.equal((await core.summarizeDiscovery(result.searchId, result.items[0].id, "u")).source, "ai-description");
});

test("검색 ID는 15분 뒤 만료", async t => {
  const load = setup(t, youtubeMock([video()]));
  const core = load("lib/discovery.ts");
  const result = await core.searchDiscovery(query, "u");
  const future = Date.now() + 16 * 60_000;
  Date.now = () => future;
  await assert.rejects(core.summarizeDiscovery(result.searchId, result.items[0].id, "u"), { status: 410 });
});

test("사용자 호출 제한과 시간 창 초기화", t => {
  const load = setup(t);
  const core = load("lib/discovery.ts");
  for (let i = 0; i < 6; i++) core.enforceDiscoveryLimit("u", "search");
  assert.throws(() => core.enforceDiscoveryLimit("u", "search"), { status: 429 });
  core.enforceDiscoveryLimit("other", "search");
  const future = Date.now() + 61_000;
  Date.now = () => future;
  assert.doesNotThrow(() => core.enforceDiscoveryLimit("u", "search"));
});

test("검색 API와 요약 API는 비로그인 요청을 거절", async t => {
  setup(t);
  const load = loadModules({ "@/lib/api-auth": { getSessionUser: async () => null, unauthorized: () => json({ error: "로그인이 필요합니다" }, 401) }, "@/lib/prisma": {} });
  const search = load("app/api/discover/route.ts");
  const summary = load("app/api/discover/summary/route.ts");
  assert.equal((await search.GET()).status, 401);
  assert.equal((await search.POST(new Request("https://local/api/discover", { method: "POST", body: "{}" }))).status, 401);
  assert.equal((await summary.POST(new Request("https://local/api/discover/summary", { method: "POST", body: "{}" }))).status, 401);
});

test("검색 API는 저장된 같은 YouTube ID를 표시하고 잘못된 JSON을 거절", async t => {
  setup(t, youtubeMock([video()]));
  const load = loadModules({ "@/lib/api-auth": { getSessionUser: async () => ({ id: "u" }), unauthorized: () => json({}, 401) },
    "@/lib/prisma": { prisma: { media: { findMany: async () => [{ id: "saved-1", sourceUrl: "https://youtu.be/abcdefgh001?t=20" }] } } } });
  const api = load("app/api/discover/route.ts");
  const good = await api.POST(new Request("https://local/api/discover", { method: "POST", body: JSON.stringify(query) }));
  assert.equal(good.status, 200);
  assert.equal((await good.json()).items[0].savedMediaId, "saved-1");
  const bad = await api.POST(new Request("https://local/api/discover", { method: "POST", body: "bad json" }));
  assert.equal(bad.status, 400);
  const config = await (await api.GET()).json();
  assert.equal(config.youtubeConfigured, true);
  assert.equal(config.aiConfigured, false);
  assert.equal(config.quota.gemini.limit, 10);
});

async function realQuota(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "discovery-quota-"));
  const dbPath = path.join(dir, "test.db");
  const db = new PrismaClient({ datasources: { db: { url: `file:${dbPath.replace(/\\/g, "/")}` } } });
  t.after(async () => { await db.$disconnect(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { db, dbPath, load: loadModules({ "@/lib/prisma": { prisma: db } }, false) };
}

test("일일 한도 미설정·0·잘못된 값은 외부 호출 전에 차단", async t => {
  setup(t);
  const { load } = await realQuota(t);
  const quota = load("lib/discovery-quota.ts");
  for (const value of [undefined, "", "0", "abc", "-1", "2.5", "100001"]) {
    if (value === undefined) delete process.env.GEMINI_FREE_DAILY_LIMIT; else process.env.GEMINI_FREE_DAILY_LIMIT = value;
    await assert.rejects(quota.reserveDiscoveryQuota("gemini"), /일일 보호 한도/);
  }
});

test("일일 횟수는 DB에 유지되고 재로드·다른 사용자·다른 모델로 우회할 수 없다", async t => {
  setup(t);
  process.env.GEMINI_FREE_DAILY_LIMIT = "2";
  const { db, load } = await realQuota(t);
  const quota = load("lib/discovery-quota.ts");
  await quota.reserveDiscoveryQuota("gemini");
  const reloaded = loadModules({ "@/lib/prisma": { prisma: db } }, false)("lib/discovery-quota.ts");
  assert.equal((await reloaded.discoveryQuota()).gemini.used, 1);
  process.env.GEMINI_SUMMARY_MODEL = "gemini-3.1-flash-lite";
  await reloaded.reserveDiscoveryQuota("gemini");
  assert.equal((await quota.discoveryQuota()).gemini.remaining, 0);
  await assert.rejects(quota.reserveDiscoveryQuota("gemini"), /일일 한도/);
  assert.equal((await quota.discoveryQuota()).gemini.used, 2);
});

test("동시 횟수 예약도 일일 제한을 넘지 않는다", async t => {
  setup(t);
  process.env.GEMINI_FREE_DAILY_LIMIT = "2";
  const { load } = await realQuota(t);
  const quota = load("lib/discovery-quota.ts");
  const attempts = await Promise.allSettled(Array.from({ length: 5 }, () => quota.reserveDiscoveryQuota("gemini")));
  assert.equal(attempts.filter(attempt => attempt.status === "fulfilled").length, 2);
  assert.equal((await quota.discoveryQuota()).gemini.used, 2);
});

test("태평양 자정에 사용량 초기화·DST 경계 날짜 처리", async t => {
  setup(t);
  process.env.GEMINI_FREE_DAILY_LIMIT = "1";
  const { db, load } = await realQuota(t);
  const quota = load("lib/discovery-quota.ts");
  assert.equal(quota.quotaDay(new Date("2026-10-03T06:59:59Z")), "2026-10-02");
  assert.equal(quota.quotaDay(new Date("2026-10-03T07:00:00Z")), "2026-10-03");
  assert.equal(quota.quotaDay(new Date("2026-12-03T07:59:59Z")), "2026-12-02");
  assert.equal(quota.quotaDay(new Date("2026-12-03T08:00:00Z")), "2026-12-03");
  await quota.reserveDiscoveryQuota("gemini");
  const day = quota.quotaDay();
  // 이전 날짜의 저장된 횟수가 오늘 한도를 소진하지 않는지 확인한다.
  await db.$executeRaw`UPDATE "ApiQuotaUsage" SET "id" = 'gemini:2000-01-01', "day" = '2000-01-01' WHERE "id" = ${`gemini:${day}`}`;
  assert.equal((await quota.discoveryQuota()).gemini.used, 0);
  await quota.reserveDiscoveryQuota("gemini");
});

test("Gemini 429 이후 같은 날에는 추가 외부 호출을 차단", async t => {
  const youtube = youtubeMock([video()]);
  let aiCalls = 0;
  setup(t, async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) { aiCalls++; return json({ error: "private-ai-test-key" }, 429); }
    return youtube(url, options);
  });
  process.env.GEMINI_API_KEY = "private-ai-test-key";
  process.env.GEMINI_FREE_DAILY_LIMIT = "10";
  const { load } = await realQuota(t);
  const core = load("lib/discovery.ts");
  const found = await core.searchDiscovery(query, "u");
  const first = await core.summarizeDiscovery(found.searchId, found.items[0].id, "u");
  const second = await core.summarizeDiscovery(found.searchId, found.items[0].id, "u");
  assert.equal(first.source, "description");
  assert.match(first.notice, /한도 초과/);
  assert.match(second.notice, /외부 호출을 차단/);
  assert.equal(aiCalls, 1);
  assert.equal((await load("lib/discovery-quota.ts").discoveryQuota()).gemini.providerBlocked, true);
});

test("한도 소진 후 캐시 요약은 호출 없이 제공하고 새 요약은 차단", async t => {
  const youtube = youtubeMock([video(), video("abcdefgh002")]);
  let aiCalls = 0;
  setup(t, async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      aiCalls++;
      return json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "공연 소개입니다." }] } }] });
    }
    return youtube(url, options);
  });
  process.env.GEMINI_API_KEY = "private-ai-test-key";
  process.env.GEMINI_FREE_DAILY_LIMIT = "1";
  const { load } = await realQuota(t);
  const core = load("lib/discovery.ts");
  const found = await core.searchDiscovery(query, "u");
  assert.equal((await core.summarizeDiscovery(found.searchId, found.items[0].id, "u")).source, "ai-description");
  assert.equal((await core.summarizeDiscovery(found.searchId, found.items[0].id, "u")).source, "ai-description");
  assert.equal((await core.summarizeDiscovery(found.searchId, found.items[1].id, "u")).source, "description");
  assert.equal(aiCalls, 1);
});

test("차단·잘린 Gemini 응답과 허용되지 않은 유료 모델은 요약으로 저장하지 않는다", async t => {
  const youtube = youtubeMock([video()]);
  let aiCalls = 0;
  setup(t, async (url, options) => {
    if (String(url).includes("generativelanguage.googleapis.com")) {
      aiCalls++;
      return json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "잘린 요약" }] } }] });
    }
    return youtube(url, options);
  });
  process.env.GEMINI_API_KEY = "private-ai-test-key";
  const core = loadModules()("lib/discovery.ts");
  const found = await core.searchDiscovery(query, "u");
  assert.equal((await core.summarizeDiscovery(found.searchId, found.items[0].id, "u")).source, "description");
  process.env.GEMINI_SUMMARY_MODEL = "gemini-3.1-pro-preview";
  const blocked = await core.summarizeDiscovery(found.searchId, found.items[0].id, "u");
  assert.match(blocked.notice, /Flash-Lite/);
  assert.equal(aiCalls, 1);
});
