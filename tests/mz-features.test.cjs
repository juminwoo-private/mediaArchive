const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

let db;
let tempDir;
let reactionsLib;

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-mz-"));
  db = new PrismaClient({
    datasources: { db: { url: `file:${path.join(tempDir, "test.db").replace(/\\/g, "/")}` } },
  });
  const sql = execFileSync(
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"],
    { encoding: "utf8", cwd: root },
  );
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) {
    await db.$executeRawUnsafe(statement);
  }
  await db.media.create({ data: { id: "pub-1", title: "공개 무대", type: "VIDEO", filePath: "/media/pub.mp4", durationSec: 90, isHidden: false } });
  await db.media.create({ data: { id: "sec-1", title: "시크릿 무대", type: "VIDEO", filePath: "/media/sec.mp4", durationSec: 90, isHidden: true } });

  const load = modules({ "@/lib/prisma": { prisma: db } });
  reactionsLib = load("lib/media-reactions.ts");
});

test.after(async () => {
  await db?.$disconnect();
  if (tempDir && tempDir.startsWith(path.join(os.tmpdir(), "media-mz-"))) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("리액션 입력 정규화는 허용된 이모지와 음수가 아닌 정수 초만 통과시킨다", () => {
  assert.equal(reactionsLib.normalizeReactionEmoji("🔥"), "🔥");
  assert.equal(reactionsLib.normalizeReactionEmoji("💖"), "💖");
  assert.equal(reactionsLib.normalizeReactionEmoji("🤡"), null);
  assert.equal(reactionsLib.normalizeReactionEmoji(123), null);

  assert.equal(reactionsLib.normalizeReactionTime(18.9), 18);
  assert.equal(reactionsLib.normalizeReactionTime(0), 0);
  assert.equal(reactionsLib.normalizeReactionTime(-1), null);
  assert.equal(reactionsLib.normalizeReactionTime(Number.NaN), null);
  assert.equal(reactionsLib.normalizeReactionTime(999_999), 86_400);
});

test("MediaReaction 테이블을 자동 생성하고 초·이모지별 집계를 반환한다", async () => {
  await reactionsLib.addMediaReaction("pub-1", 18, "🔥");
  await reactionsLib.addMediaReaction("pub-1", 18, "🔥");
  await reactionsLib.addMediaReaction("pub-1", 24, "💖");
  const result = await reactionsLib.getMediaReactions("pub-1");
  assert.equal(result.total, 3);
  assert.deepEqual(result.reactions, [
    { timeSec: 18, emoji: "🔥", count: 2 },
    { timeSec: 24, emoji: "💖", count: 1 },
  ]);
});

test("리액션 API는 시크릿 모드 비공개 영상을 외부에 노출하지 않는다", async () => {
  let user = null;
  const load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => user },
  });
  const api = load("app/api/media/[id]/reactions/route.ts");

  const secretGet = await api.GET(new Request("http://local/api/media/sec-1/reactions"), { params: Promise.resolve({ id: "sec-1" }) });
  assert.equal(secretGet.status, 404);

  const badPost = await api.POST(
    new Request("http://local/api/media/pub-1/reactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emoji: "🚀", timeSec: 10 }),
    }),
    { params: Promise.resolve({ id: "pub-1" }) },
  );
  assert.equal(badPost.status, 400);

  const okPost = await api.POST(
    new Request("http://local/api/media/pub-1/reactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emoji: "👑", timeSec: 999 }),
    }),
    { params: Promise.resolve({ id: "pub-1" }) },
  );
  assert.equal(okPost.status, 201);
  const body = await okPost.json();
  // durationSec(90)으로 클램핑되었는지 확인
  assert.ok(body.reactions.some(r => r.timeSec === 90 && r.emoji === "👑"));
});

test("기념일 이스터에그는 생일·데뷔일을 파싱하고 연말·연초 경계를 포함해 D-7 이내만 반환한다", () => {
  const load = modules({});
  const { detectAnniversaries } = load("lib/anniversary.ts");

  const dec30 = new Date(2026, 11, 30);
  const matches = detectAnniversaries([
    ["출생", "2000년 1월 2일"],
    ["데뷔", "2019. 12. 30."],
    ["소속사", "2020년 5월 1일"],
    ["별명", "1월 1일 요정"],
  ], dec30);

  assert.equal(matches.length, 2);
  assert.equal(matches[0].kind, "debut");
  assert.equal(matches[0].daysUntil, 0);
  assert.equal(matches[0].yearsCount, 7);
  assert.equal(matches[1].kind, "birthday");
  assert.equal(matches[1].daysUntil, 3);

  const feb27 = new Date(2026, 1, 27);
  const edgeMatches = detectAnniversaries([
    ["생년월일", "2004년 2월 29일"],
    ["데뷔", "2012.03"],
  ], feb27);
  assert.equal(edgeMatches.length, 1);
  assert.equal(edgeMatches[0].kind, "birthday");
  assert.equal(edgeMatches[0].daysUntil, 1);
  assert.equal(edgeMatches[0].yearsCount, 22);
});

test("무드 컬러 분류는 색상각과 어두운 휘도를 구분하고 텍스트 폴백도 결정적이다", () => {
  const load = modules({});
  const { classifyHueToMood, fallbackTextMood } = load("lib/mood-color.ts");

  assert.equal(classifyHueToMood(0, 0.5), "red");
  assert.equal(classifyHueToMood(120, 0.5), "mint");
  assert.equal(classifyHueToMood(210, 0.5), "blue");
  assert.equal(classifyHueToMood(285, 0.5), "purple");
  assert.equal(classifyHueToMood(210, 0.15), "dark");
  assert.equal(classifyHueToMood(null, 0.5), "dark");

  assert.equal(fallbackTextMood("체리 레드 직캠"), "red");
  assert.equal(fallbackTextMood("Y2K 사이버 실버 무대"), "blue");
  assert.equal(fallbackTextMood("일반 무대 영상"), fallbackTextMood("일반 무대 영상"));
});

test("pickDueReactions는 1배속·2배속 건너뛰기·탐색 점프를 정확히 구분하고 중복 재생을 막는다", () => {
  const { pickDueReactions } = modules({})("lib/media-reactions-shared.ts");
  const buckets = [
    { timeSec: 50, emoji: "🔥", count: 1 },
    { timeSec: 167, emoji: "🔥", count: 2 },
    { timeSec: 167, emoji: "💖", count: 4 },
    { timeSec: 167, emoji: "😭", count: 1 },
    { timeSec: 167, emoji: "👑", count: 1 },
  ];

  // 1배속 정상 진입 (166 -> 167): count 높은 순으로 최대 3개 반환
  const hit = pickDueReactions(buckets, 166, 167);
  assert.equal(hit.length, 3);
  assert.deepEqual(hit.map(b => b.emoji), ["💖", "🔥", "😭"]);

  // 2배속/지연으로 정수 초를 건너뛴 경우 (166 -> 168)도 167초 반응 포함
  assert.equal(pickDueReactions(buckets, 166, 168).length, 3);

  // 같은 초 반복 호출은 중복 표시하지 않음
  assert.deepEqual(pickDueReactions(buckets, 167, 167), []);

  // 먼 위치로 점프(10 -> 167)할 때는 중간(50초)은 건너뛰고 167초만 표시
  const jumped = pickDueReactions(buckets, 10, 167);
  assert.equal(jumped.length, 3);
  assert.ok(jumped.every(b => b.timeSec === 167));
});

test("sanitizeFourCutDraft와 pickDraftKeysToPrune은 4컷 임시저장을 검증하고 오래된 항목을 정리한다", () => {
  const { sanitizeFourCutDraft, pickDraftKeysToPrune } = modules({})("lib/four-cut-drafts.ts");

  assert.equal(sanitizeFourCutDraft(null), null);
  assert.equal(sanitizeFourCutDraft({ mediaId: "m1", shots: [] }), null);
  assert.equal(sanitizeFourCutDraft({ mediaId: "m1", shots: [{ id: 1, dataUrl: "https://evil.test/x.png", timeSec: 5 }] }), null);

  const valid = sanitizeFourCutDraft({
    mediaId: "m1",
    shots: [
      { id: 1, dataUrl: "data:image/jpeg;base64,AAA", timeSec: 12.5 },
      { id: 2, dataUrl: "data:image/png;base64,BBB", timeSec: 30 },
      { id: 3, dataUrl: "data:image/jpeg;base64,CCC", timeSec: 45 },
      { id: 4, dataUrl: "data:image/jpeg;base64,DDD", timeSec: 60 },
      { id: 5, dataUrl: "data:image/jpeg;base64,EEE", timeSec: 75 },
    ],
    frame: "y2k",
    caption: "테스트 캡션",
    showTime: false,
    showStickers: true,
    decoStickers: [{ id: 10, text: "🎀", nx: 2, ny: -1, size: 40, rot: 15 }],
    updatedAt: 1000,
  });

  assert.ok(valid);
  assert.equal(valid.shots.length, 4);
  assert.equal(valid.frame, "y2k");
  assert.equal(valid.showTime, false);
  assert.equal(valid.decoStickers[0].nx, 0.96);
  assert.equal(valid.decoStickers[0].ny, 0.04);

  const toPrune = pickDraftKeysToPrune([
    { mediaId: "old", updatedAt: 10 },
    { mediaId: "mid", updatedAt: 20 },
    { mediaId: "new", updatedAt: 30 },
  ], 2);
  assert.deepEqual(toPrune, ["old"]);
});
