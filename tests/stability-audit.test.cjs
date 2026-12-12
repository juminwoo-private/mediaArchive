const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const util = require("node:util");
const sharp = require("sharp");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

test("YOUTUBE_FREE_DAILY_LIMIT가 빈 문자열일 때 0 대신 기본 한도 100을 적용한다", async t => {
  const folder = mkdtempSync(path.join(tmpdir(), "archive-quota-empty-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  const prevLimit = process.env.YOUTUBE_FREE_DAILY_LIMIT;
  t.after(async () => {
    if (prevLimit === undefined) delete process.env.YOUTUBE_FREE_DAILY_LIMIT;
    else process.env.YOUTUBE_FREE_DAILY_LIMIT = prevLimit;
    await db.$disconnect();
    rmSync(folder, { recursive: true, force: true });
  });

  process.env.YOUTUBE_FREE_DAILY_LIMIT = "";
  const { discoveryQuota } = modules({ "@/lib/prisma": { prisma: db } })("lib/discovery-quota.ts");
  const quota = await discoveryQuota();
  assert.equal(quota.youtube.limit, 100);
  assert.equal(quota.youtube.available, true);
});

test("방송 무대 판별: NFD 한글과 전각 기호를 정규화하고 channels.items 누락 응답에서도 크래시하지 않는다", async () => {
  const { possibleShows, hasPerformanceTitle, matchBroadcasts } = modules({
    "./discovery": {
      youtubeRequest: async () => ({}),
    },
  })("lib/broadcast-stages.ts");

  assert.equal(possibleShows({ shows: ["kbs"], tracks: "" }, "아이브 - I AM [뮤직뱅크]".normalize("NFD")).length, 1);
  assert.equal(possibleShows({ shows: ["kbs"], tracks: "" }, "아이브 - I AM [직캠]".normalize("NFD")).length, 0);
  assert.equal(possibleShows({ shows: ["champion"], tracks: "" }, "쇼！챔피언 에스파 - Supernova").length, 1);
  assert.equal(hasPerformanceTitle("인기가요 - I AM".normalize("NFD")), true);

  const found = await matchBroadcasts(
    { shows: ["kbs"], tracks: "" },
    [{ id: "vid1", snippet: { channelId: "UCmissing", title: "아이브 - I AM [Music Bank]", description: "", publishedAt: "", channelTitle: "KBS" } }],
  );
  assert.equal(found.size, 0);
});

test("인물 매칭(classify): 한국어 조사·한영 밀착은 매칭하고 오탐 단어(맛있지·LIVE)는 여전히 차단한다", () => {
  const { classify } = modules()("lib/person-collection-shared.ts");
  const ive = { enabled: true, query: "아이브", since: "2024-01-01", exclude: "", limit: 10, interval: 6, reviewOnly: false, aliases: "IVE", stage: { shows: ["kbs"], tracks: "" } };
  assert.equal(classify(ive, "[더 시즌즈] 아이브의 신곡 무대 - I AM", "", "아이브", true), "auto");
  assert.equal(classify(ive, "[뮤직뱅크] IVE아이브 - I AM", "", "아이브", true), "auto");
  assert.equal(classify(ive, "LIVE - 타 그룹 [Music Bank]", "", "아이브", true), "skip");

  const aespa = { ...ive, query: "에스파", aliases: "aespa" };
  assert.equal(classify(aespa, "[뮤직뱅크] 에스파가 돌아왔다! - Supernova", "", "에스파", true), "auto");

  const itzy = { ...ive, query: "잇지", aliases: "있지, ITZY" };
  assert.equal(classify(itzy, "맛있지 - 신곡 [Music Bank]", "", "잇지", true), "skip");
});

test("인물 자동 수집: 진행 중(RUNNING/QUEUED) 다운로드가 있어도 영구 duplicate로 고착되지 않는다", async t => {
  const folder = mkdtempSync(path.join(tmpdir(), "archive-collect-dl-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  t.after(async () => {
    await db.$disconnect();
    rmSync(folder, { recursive: true, force: true });
  });

  const sql = execFileSync(
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"],
    { encoding: "utf8" },
  );
  for (const stmt of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(stmt);

  await db.user.create({ data: { id: "admin1", username: "admin1", password: "pw", role: "ADMIN" } });
  await db.person.create({ data: { id: "p1", name: "아이브" } });
  await db.downloadJob.create({
    data: { id: "job-running", url: "https://www.youtube.com/watch?v=abcdefghijk", quality: "best", options: "{}", status: "RUNNING", userId: "admin1" },
  });

  const collect = modules({
    "@/lib/prisma": { prisma: db },
    "./discovery": {
      DiscoveryError: class DiscoveryError extends Error {},
      durationSeconds: () => 180,
      youtubeRequest: async endpoint => {
        if (endpoint === "search") return { items: [{ id: { videoId: "abcdefghijk" } }] };
        return {
          items: [{
            id: "abcdefghijk",
            snippet: {
              title: "아이브 - I AM 무대",
              description: "",
              publishedAt: new Date(Date.now() - 3600_000).toISOString(),
              channelId: "ch1",
              channelTitle: "Channel",
              liveBroadcastContent: "none",
            },
            contentDetails: { duration: "PT3M" },
          }],
        };
      },
    },
    "./discovery-quota": {
      DiscoveryQuotaError: class DiscoveryQuotaError extends Error {},
      discoveryQuota: async () => ({ youtube: { used: 0, limit: 100, available: true } }),
      nextQuotaReset: () => Date.now() + 3600_000,
    },
  })("lib/person-collection.ts");

  await collect.saveCollection("p1", "admin1", {
    enabled: true, query: "아이브", since: "2026-01-01", exclude: "", limit: 10, interval: 6, reviewOnly: false, aliases: "",
  });
  await collect.runCollection("p1", true);

  const itemsDuringDownload = await db.$queryRaw`SELECT status FROM PersonCollectionItem WHERE personId='p1' AND videoId='abcdefghijk'`;
  assert.equal(itemsDuringDownload.length, 0);

  // 다운로드가 실패로 끝난 뒤 재수집하면 정상 등록된다
  await db.downloadJob.update({ where: { id: "job-running" }, data: { status: "FAILED" } });
  await collect.runCollection("p1", true);
  assert.equal(await db.media.count({ where: { personId: "p1", sourceUrl: { contains: "abcdefghijk" } } }), 1);
});

test("extractCover: 첫 타임스탬프 추출이 실패해도 두 번째 폴백 지점으로 커버를 추출한다", async () => {
  const validJpeg = await sharp({
    create: { width: 128, height: 72, channels: 3, background: { r: 30, g: 30, b: 30 } },
  })
    .composite(
      Array.from({ length: 16 }, (_, idx) => ({
        input: {
          create: {
            width: 12,
            height: 12,
            channels: 3,
            background: idx % 2 === 0 ? { r: 245, g: 245, b: 245 } : { r: 240, g: 30, b: 30 },
          },
        },
        left: (idx % 4) * 30 + 6,
        top: Math.floor(idx / 4) * 16 + 4,
      })),
    )
    .jpeg()
    .toBuffer();

  let calls = 0;
  const fakeExecFile = (_bin, _args, _opts, cb) => {
    calls++;
    if (calls === 1) cb(new Error("seek error at first offset"));
    else cb(null, validJpeg, Buffer.alloc(0));
  };
  fakeExecFile[util.promisify.custom] = async () => {
    calls++;
    if (calls === 1) throw new Error("seek error at first offset");
    return { stdout: validJpeg, stderr: Buffer.alloc(0) };
  };
  const { extractCover, usableFrame } = modules({
    "node:child_process": { execFile: fakeExecFile },
  })("lib/quality-cover.ts");

  assert.equal(await usableFrame(validJpeg), true);
  const buf = await extractCover("ffmpeg", "video.mp4", 10);
  assert.ok(buf);
  assert.equal(calls, 2);
});

test("searchCommands: 비ASCII 대문자(ROSÉ) 검색어와 빈 문자열 thumbnailPath를 정확히 처리한다", async t => {
  const folder = mkdtempSync(path.join(tmpdir(), "archive-cmd-unicode-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  t.after(async () => {
    await db.$disconnect();
    rmSync(folder, { recursive: true, force: true });
  });

  const sql = execFileSync(
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"],
    { encoding: "utf8" },
  );
  for (const stmt of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(stmt);

  await db.person.create({ data: { id: "rose", name: "ROSÉ" } });
  await db.media.createMany({
    data: [
      { id: "m-empty-thumb", title: "ROSÉ 무대 1", filePath: "/media/r1.mp4", thumbnailPath: "", type: "VIDEO", personId: "rose", createdAt: new Date(2000) },
      { id: "m-good-thumb", title: "ROSÉ 무대 2", filePath: "/media/r2.mp4", thumbnailPath: "good.jpg", type: "VIDEO", personId: "rose", createdAt: new Date(1000) },
    ],
  });

  const { searchCommands } = modules({ "@/lib/prisma": { prisma: db } })("lib/command-search.ts");
  for (const q of ["rosé", "ROSÉ"]) {
    const hits = await searchCommands(q, null);
    assert.ok(hits.some(item => item.kind === "person" && item.label === "ROSÉ"), `검색 실패: ${q}`);
    const rosePerson = hits.find(item => item.kind === "person");
    assert.ok(rosePerson.image && rosePerson.image.includes("id=m-good-thumb"));
  }
});

test("media-file-backup: \\\\?\\UNC\\ 호스트명을 정확히 파싱해 동일 NAS 백업 대상 여부를 판별한다", () => {
  const { sharesSourceLocation } = modules({
    "@/lib/media-storage": { isNetworkPath: value => /^[\\/]{2}[^\\/]/.test(value) },
  })("lib/media-file-backup.ts");

  assert.equal(sharesSourceLocation("\\\\?\\UNC\\nas1\\backup", "\\\\nas1\\media"), true);
  assert.equal(sharesSourceLocation("\\\\?\\UNC\\nas2\\backup", "\\\\?\\UNC\\nas1\\media"), false);
});
