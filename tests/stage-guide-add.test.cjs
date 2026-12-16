const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const load = modules({
  "@/lib/download-queue": { kickQueue: () => {} },
  "@/lib/external-metadata": {
    fetchQuickLinkMetadata: async () => ({ title: "", thumbnailUrl: null, durationSec: null }),
    fetchYouTubeChaptersFast: async () => [],
    youtubeFallbackThumbnail: id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  },
  "@/lib/media-db": {
    createMediaWithRelations: async () => ({ id: "noop" }),
    findDuplicateMedia: async () => null,
  },
  "@/lib/media-markers": {
    saveChaptersIfUntouched: async () => {},
  },
  "@/lib/prisma": {
    prisma: {
      downloadJob: {
        findMany: async () => [],
        create: async () => ({ id: "noop" }),
      },
    },
  },
});

const { archivedAppearance } = load("lib/stage-guide.ts");
const {
  MAX_BULK_STAGE_ADD,
  addMissingStagesToArchive,
  buildActiveQueueLookup,
  buildFallbackStageTitle,
  buildStageMemo,
  isUrlInActiveQueue,
} = load("lib/stage-guide-add.ts");

test("buildStageMemo는 archivedAppearance가 방송사·곡·날짜를 정확히 인식할 수 있는 메모를 생성한다", () => {
  const memo = buildStageMemo("sbs", "SHEESH", "2024-04-07");
  assert.equal(memo, "음악방송 · SBS 인기가요 · SHEESH\n방송일: 2024-04-07");

  const episode = archivedAppearance(
    {
      id: "media-sheesh",
      title: buildFallbackStageTitle("베이비몬스터", "SHEESH", "sbs", "2024-04-07"),
      memo,
    },
    "베이비몬스터",
  );
  assert.deepEqual(episode, {
    show: "sbs",
    song: "SHEESH",
    date: "2024-04-07",
    mediaId: "media-sheesh",
  });
});

test("buildActiveQueueLookup과 isUrlInActiveQueue는 형식이 달라도 같은 유튜브 영상을 식별한다", () => {
  const lookup = buildActiveQueueLookup(["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
  assert.equal(isUrlInActiveQueue("https://youtu.be/dQw4w9WgXcQ", lookup), true);
  assert.equal(isUrlInActiveQueue("https://www.youtube.com/watch?v=otherVideo1", lookup), false);
});

test("addMissingStagesToArchive(link)는 링크 등록, 중복 건너뛰기, 유효하지 않은 주소 거부를 처리한다", async () => {
  const createdMedia = [];
  const savedChapters = [];
  let kickCount = 0;

  const summary = await addMissingStagesToArchive({
    person: { id: "p-bm", name: "베이비몬스터" },
    userId: "admin-1",
    mode: "link",
    targets: [
      { url: "https://www.youtube.com/watch?v=vidNew00001", show: "sbs", date: "2024-04-07", song: "SHEESH" },
      { url: "https://www.youtube.com/watch?v=vidDup00002", show: "mnet", date: "2024-04-11", song: "SHEESH" },
      { url: "https://youtu.be/vidQueue003", show: "sbs", date: "2024-04-14", song: "SHEESH" },
      { url: "http://evil.example.com/watch?v=123", show: "sbs", date: "2024-04-21", song: "SHEESH" },
      { url: "https://www.youtube.com/watch?v=vidFall0004", show: "mnet", date: "2024-04-18", song: "SHEESH" },
    ],
    deps: {
      findActiveQueueUrls: async () => ["https://www.youtube.com/watch?v=vidQueue003"],
      findDuplicateMedia: async url => (url.includes("vidDup00002") ? { id: "dup", title: "dup", sourceUrl: url, isHidden: false, userId: "admin-1" } : null),
      fetchQuickLinkMetadata: async url => {
        if (url.includes("vidFall0004")) throw new Error("network down");
        return {
          title: "BABYMONSTER - SHEESH @SBS 인기가요",
          thumbnailUrl: "https://i.ytimg.com/vi/vidNew00001/maxresdefault.jpg",
          durationSec: 215,
          chapters: [
            { label: "Intro", startSec: 0, endSec: 20 },
            { label: "Stage", startSec: 20, endSec: 215 },
          ],
        };
      },
      createMediaWithRelations: async input => {
        createdMedia.push(input);
        return { id: `m-${createdMedia.length}` };
      },
      saveChaptersIfUntouched: async (mediaId, chapters) => {
        savedChapters.push({ mediaId, count: chapters.length });
      },
      fetchYouTubeChaptersFast: async () => [],
      kickQueue: () => { kickCount += 1; },
    },
  });

  assert.equal(kickCount, 0);
  assert.equal(summary.added, 2);
  assert.equal(summary.skipped, 2);
  assert.equal(summary.failed, 1);
  assert.equal(createdMedia[0].title, "BABYMONSTER - SHEESH @SBS 인기가요");
  assert.equal(createdMedia[0].recordedAt, "2024-04-07");
  assert.equal(createdMedia[0].memo, "음악방송 · SBS 인기가요 · SHEESH\n방송일: 2024-04-07");
  assert.equal(createdMedia[0].personName, "베이비몬스터");
  assert.equal(createdMedia[1].title, "베이비몬스터 - SHEESH (Mnet 엠카운트다운 2024-04-18)");
  assert.equal(createdMedia[1].thumbnailPath, "https://i.ytimg.com/vi/vidFall0004/hqdefault.jpg");
  assert.deepEqual(savedChapters, [{ mediaId: "m-1", count: 2 }]);
});

test("addMissingStagesToArchive(download)는 배치 내 중복을 제거하고 최대 20건까지만 대기열에 등록한다", async () => {
  const jobs = [];
  let kickCount = 0;

  const targets = Array.from({ length: 25 }, (_, index) => ({
    url: `https://www.youtube.com/watch?v=vidBatch${String(index).padStart(3, "0")}`,
    show: "sbs",
    date: "2024-04-07",
    song: "SHEESH",
  }));
  // 첫 번째 항목과 동일한 영상 ID를 short URL로 한 번 더 넣어 배치 내 중복 제거 확인
  targets.splice(1, 0, {
    url: "https://youtu.be/vidBatch000",
    show: "sbs",
    date: "2024-04-07",
    song: "SHEESH",
  });

  const summary = await addMissingStagesToArchive({
    person: { id: "p-bm", name: "베이비몬스터" },
    userId: "admin-1",
    mode: "download",
    targets,
    deps: {
      findActiveQueueUrls: async () => [],
      findDuplicateMedia: async () => null,
      createDownloadJob: async data => {
        jobs.push(data);
        return { id: `job-${jobs.length}` };
      },
      kickQueue: () => { kickCount += 1; },
    },
  });

  assert.equal(MAX_BULK_STAGE_ADD, 20);
  assert.equal(summary.queued, 20);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.failed, 0);
  assert.equal(jobs.length, 20);
  assert.equal(kickCount, 1);

  const firstOptions = JSON.parse(jobs[0].options);
  assert.equal(jobs[0].quality, "best");
  assert.equal(jobs[0].thumbnailUrl, "https://i.ytimg.com/vi/vidBatch000/hqdefault.jpg");
  assert.deepEqual(firstOptions, {
    personName: "베이비몬스터",
    memo: "음악방송 · SBS 인기가요 · SHEESH\n방송일: 2024-04-07",
    recordedAt: "2024-04-07",
    subtitles: false,
  });
});

test("신규 대기열 추가 건이 0건이면 kickQueue를 호출하지 않는다", async () => {
  let kickCount = 0;
  const summary = await addMissingStagesToArchive({
    person: { id: "p-bm", name: "베이비몬스터" },
    userId: "admin-1",
    mode: "download",
    targets: [
      { url: "https://www.youtube.com/watch?v=vidQueue001", show: "sbs", date: "2024-04-07", song: "SHEESH" },
    ],
    deps: {
      findActiveQueueUrls: async () => ["https://www.youtube.com/watch?v=vidQueue001"],
      findDuplicateMedia: async () => null,
      createDownloadJob: async () => ({ id: "should-not-create" }),
      kickQueue: () => { kickCount += 1; },
    },
  });

  assert.equal(summary.queued, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(kickCount, 0);
});

const { getYouTubeVideoId } = load("lib/media-url.ts");

for (const [firstMode, secondMode, firstStatus, secondStatus, failFirst] of [
  ["link", "link", "added", "duplicate", false],
  ["download", "download", "queued", "already_queued", false],
  ["link", "download", "added", "duplicate", false],
  ["download", "link", "queued", "already_queued", false],
  ["link", "download", "failed", "queued", true],
]) {
  test(`overlapping ${firstMode} and ${secondMode} requests resolve as ${firstStatus} and ${secondStatus}`, async () => {
    const videoId = "vidRace0001";
    const media = new Set();
    const jobs = [];
    let attempts = 0;
    let writing;
    let release;
    const firstWriteStarted = new Promise(resolve => { writing = resolve; });
    const firstWriteMayFinish = new Promise(resolve => { release = resolve; });

    async function write(url, persist) {
      if (getYouTubeVideoId(url) === videoId && ++attempts === 1) {
        writing();
        await firstWriteMayFinish;
        if (failFirst) throw new Error("write failed");
      }
      persist(url);
      return { id: url };
    }

    const common = {
      person: { id: "person", name: "BABYMONSTER" },
      userId: "admin",
      deps: {
        findActiveQueueUrls: async () => jobs.slice(),
        findDuplicateMedia: async url => media.has(getYouTubeVideoId(url)) ? { id: url } : null,
        createMediaWithRelations: async ({ sourceUrl }) => write(sourceUrl, url => media.add(getYouTubeVideoId(url))),
        createDownloadJob: async ({ url }) => write(url, value => jobs.push(value)),
      },
    };
    const stage = { show: "sbs", date: "2024-04-07", song: "SHEESH" };
    const individual = addMissingStagesToArchive({
      ...common,
      mode: firstMode,
      targets: [{ ...stage, url: `https://youtu.be/${videoId}` }],
    });
    await firstWriteStarted;

    const bulk = addMissingStagesToArchive({
      ...common,
      mode: secondMode,
      targets: [
        { ...stage, url: `https://www.youtube.com/watch?v=${videoId}&t=15` },
        { ...stage, url: "https://youtu.be/vidRace0002" },
      ],
    });
    await new Promise(resolve => setImmediate(resolve));
    release();

    const [individualResult, bulkResult] = await Promise.all([individual, bulk]);
    assert.equal(individualResult.results[0].status, firstStatus);
    assert.equal(bulkResult.results[0].status, secondStatus);
    assert.equal(bulkResult.results[1].status, secondMode === "link" ? "added" : "queued");
    assert.equal(attempts, failFirst ? 2 : 1);
  });
}
