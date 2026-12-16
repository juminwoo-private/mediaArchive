const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

const config = {
  enabled: false, format: "all", query: "오마이걸 아린", since: "2024-01-01",
  exclude: "리액션", limit: 2, interval: 6, reviewOnly: false,
};
const candidate = (id, title, extra) => ({
  id, title, publishedAt: "2024-01-04T00:00:00.000Z", channel: "테스트 채널", duration: 240, reason: "",
  ...extra,
});

test("draft verdicts account for ambiguity, quota, exclusions and unverified formats", () => {
  const { evaluateCollectionPreview } = modules()("lib/person-collection-preview");
  const existing = { alreadySaved: new Set(["duplicated1"]), activeDownload: new Set(), addedToday: 1 };
  const candidates = [
    candidate("aaaaaaaaaaa", "오마이걸 아린 무대"),
    candidate("bbbbbbbbbbb", "오마이걸 아린 컴백"),
    candidate("ccccccccccc", "아린 무대"),
    candidate("duplicated1", "오마이걸 아린 리액션"),
    candidate("ddddddddddd", "오마이걸 아린 리액션"),
    candidate("eeeeeeeeeee", "오마이걸 아린 짧은 영상", { duration: 90 }),
  ].map(video => ({ video }));
  const result = evaluateCollectionPreview(config, "아린", candidates, existing);
  assert.deepEqual(result.counts, { register: 1, review: 3, exclude: 2 });
  assert.deepEqual(result.reasons.exclude, { "중복 영상": 1, "제외 단어": 1 });
  assert.deepEqual(result.reasons.review, { "일일 자동 등록 수 초과": 2, "인물 확인 필요": 1 });
  const videoOnly = evaluateCollectionPreview({ ...config, format: "video" }, "아린", candidates, existing);
  assert.equal(videoOnly.reasons.review["영상 유형 추가 확인 필요"], 1);
});

test("admin previews an unsaved draft on an isolated library without changing rule, candidates or schedule", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "collection-preview-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(dir, "test.db").replaceAll("\\", "/") } } });
  t.after(async () => {
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const env = { key: process.env.YOUTUBE_API_KEY, limit: process.env.YOUTUBE_FREE_DAILY_LIMIT };
  delete process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_FREE_DAILY_LIMIT = "1";
  t.after(() => {
    if (env.key === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = env.key;
    if (env.limit === undefined) delete process.env.YOUTUBE_FREE_DAILY_LIMIT;
    else process.env.YOUTUBE_FREE_DAILY_LIMIT = env.limit;
  });
  const calls = [];
  let allowLive = false;
  t.mock.method(global, "fetch", async input => {
    assert.ok(allowLive, "cached preview must not use network");
    const url = new URL(input);
    assert.equal(url.hostname, "www.googleapis.com");
    const resource = url.pathname.split("/").at(-1);
    calls.push(resource);
    if (resource === "search") {
      assert.equal(url.searchParams.has("pageToken"), false);
      assert.equal(url.searchParams.get("maxResults"), "50");
      return Response.json({ items: [{ id: { videoId: "lllllllllll" } }], nextPageToken: "not-followed" });
    }
    if (resource === "videos") {
      assert.equal(url.searchParams.get("id"), "lllllllllll");
      return Response.json({ items: [{
        id: "lllllllllll", snippet: {
          title: "오마이걸 아린 - 첫 무대 [Music Bank]", channelTitle: "KBS Kpop", channelId: "official",
          description: "", publishedAt: "2024-01-04T00:00:00Z",
        },
        status: { privacyStatus: "public", embeddable: true }, contentDetails: { duration: "PT4M" },
      }] });
    }
    assert.equal(resource, "channels");
    assert.equal(url.searchParams.get("id"), "official");
    return Response.json({ items: [{ id: "official", snippet: { customUrl: "@KBSKpop" } }] });
  });
  const schema = execFileSync(process.execPath, [
    path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty",
    "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script",
  ], { encoding: "utf8" });
  for (const statement of schema.split(";").map(value => value.trim()).filter(Boolean)) {
    await db.$executeRawUnsafe(statement);
  }
  const admin = await db.user.create({ data: { username: "admin", password: "fake", role: "ADMIN" } });
  const person = await db.person.create({ data: { name: "아린" } });
  let user = null;
  const load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": {
      getSessionUser: async () => user,
      isAdmin: value => value?.role === "ADMIN",
      unauthorized: () => new Response(null, { status: 401 }),
      forbidden: () => new Response(null, { status: 403 }),
      notFound: () => new Response(null, { status: 404 }),
    },
  });
  const { POST } = load("app/api/manage/person-collection/route");
  const preview = (draft, action = "preview") => POST(new Request("http://localhost/api/manage/person-collection", {
    method: "POST", body: JSON.stringify({ action, personId: person.id, config: draft }),
  }));
  assert.equal((await preview(config)).status, 401);
  user = { ...admin, role: "USER" };
  assert.equal((await preview(config)).status, 403);
  user = admin;
  assert.equal((await preview({ ...config, limit: 0 })).status, 400);
  assert.equal((await (await preview(config)).json()).liveAvailable, false);
  assert.equal((await preview(config, "previewLive")).status, 400);
  process.env.YOUTUBE_API_KEY = "fake-key-for-test";
  assert.equal((await (await preview(config)).json()).liveAvailable, true);
  assert.deepEqual(calls, []);

  assert.equal((await preview({ ...config, limit: 0 }, "previewLive")).status, 400);
  allowLive = true;
  const liveDraft = { ...config, stage: { tracks: "", shows: ["kbs"] } };
  const responseLive = await preview(liveDraft, "previewLive");
  assert.equal(responseLive.status, 200);
  const liveResult = await responseLive.json();
  assert.deepEqual(liveResult.counts, { register: 1, review: 0, exclude: 0 });
  assert.equal(liveResult.sample[0].video.stage, "KBS 뮤직뱅크");
  assert.deepEqual(calls, ["search", "videos", "channels"]);
  assert.equal((await preview(liveDraft, "previewLive")).status, 429);
  assert.equal((await (await preview(config)).json()).liveAvailable, false);
  assert.deepEqual(calls, ["search", "videos", "channels"]);
  assert.deepEqual(await db.$queryRaw`SELECT used FROM ApiQuotaUsage WHERE provider='youtube'`, [{ used: 1 }]);
  assert.deepEqual(await db.$queryRaw`SELECT * FROM PersonCollectionRule`, []);
  assert.deepEqual(await db.$queryRaw`SELECT * FROM PersonCollectionItem`, []);
  assert.equal(await db.media.count(), 0);
  allowLive = false;
  const worker = load("lib/person-collection");
  t.mock.method(worker, "startPersonCollection", () => assert.fail("preview must not start work"));
  await worker.saveCollection(person.id, admin.id, config);
  const review = candidate("aaaaaaaaaaa", "오마이걸 아린 공연");
  const reported = candidate("bbbbbbbbbbb", "오마이걸 아린 리액션");
  const timestamp = new Date().toISOString();
  await db.$executeRaw`INSERT INTO PersonCollectionItem(personId,videoId,status,payload,actionAt)
    VALUES(${person.id},${review.id},'review',${JSON.stringify(review)},${timestamp})`;
  await db.$executeRaw`INSERT INTO PersonCollectionReport(id,personId,updatedAt,payload)
    VALUES('report',${person.id},${timestamp},'{}')`;
  await db.$executeRaw`INSERT INTO PersonCollectionExcluded(reportId,reason,videoId,payload)
    VALUES('report','keyword',${reported.id},${JSON.stringify(reported)})`;
  const state = async () => Promise.all([
    db.$queryRaw`SELECT * FROM PersonCollectionRule`, db.$queryRaw`SELECT * FROM PersonCollectionItem`,
    db.$queryRaw`SELECT * FROM PersonCollectionReport`, db.$queryRaw`SELECT * FROM PersonCollectionExcluded`,
    db.media.findMany(),
  ]);
  const before = await state();
  assert.equal((await preview(config, "previewLive")).status, 409);
  const unchanged = await (await preview(config)).json();
  assert.deepEqual(unchanged.reasons.exclude, { "이미 검토 중": 1, "제외 단어": 1 });
  const response = await preview({ ...config, exclude: "", limit: 1 });
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.deepEqual(result.counts, { register: 1, review: 1, exclude: 0 });
  assert.equal(result.reasons.review["일일 자동 등록 수 초과"], 1);
  assert.deepEqual(await state(), before);
});
