const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const loadExternal = modules({});
const externalMedia = loadExternal("lib/external-media.ts");

test("isExternalLinkPath는 빈 경로만 외부 링크로 판별한다", () => {
  assert.equal(externalMedia.isExternalLinkPath(""), true);
  assert.equal(externalMedia.isExternalLinkPath("   "), true);
  assert.equal(externalMedia.isExternalLinkPath(null), true);
  assert.equal(externalMedia.isExternalLinkPath(undefined), true);
  assert.equal(externalMedia.isExternalLinkPath("/media/clip.mp4"), false);
});

test("getExternalPlaybackInfo는 YouTube, 직링크 영상, 일반 웹페이지, 잘못된 URL을 정확히 구분한다", () => {
  const watch = externalMedia.getExternalPlaybackInfo("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.deepEqual(watch, {
    kind: "youtube",
    videoId: "dQw4w9WgXcQ",
    embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });

  const shortLink = externalMedia.getExternalPlaybackInfo("https://youtu.be/dQw4w9WgXcQ?t=42");
  assert.equal(shortLink?.kind, "youtube");
  assert.equal(shortLink?.videoId, "dQw4w9WgXcQ");

  const shorts = externalMedia.getExternalPlaybackInfo("https://www.youtube.com/shorts/dQw4w9WgXcQ");
  assert.equal(shorts?.kind, "youtube");
  assert.equal(shorts?.videoId, "dQw4w9WgXcQ");

  const direct = externalMedia.getExternalPlaybackInfo("https://cdn.example.com/clips/stage_01.mp4?token=1");
  assert.deepEqual(direct, {
    kind: "direct-video",
    url: "https://cdn.example.com/clips/stage_01.mp4?token=1",
    sourceUrl: "https://cdn.example.com/clips/stage_01.mp4?token=1",
  });

  const page = externalMedia.getExternalPlaybackInfo("https://vimeo.com/123456");
  assert.deepEqual(page, {
    kind: "external-page",
    url: "https://vimeo.com/123456",
    hostname: "vimeo.com",
    sourceUrl: "https://vimeo.com/123456",
  });

  assert.equal(externalMedia.getExternalPlaybackInfo("javascript:alert(1)"), null);
  assert.equal(externalMedia.getExternalPlaybackInfo(""), null);
});

test("파일 삭제 후 링크 전환은 확인 가능한 공개 영상 주소만 지원한다", () => {
  const convert = externalMedia.getLinkConversionPlayback;
  assert.equal(convert("https://youtu.be/dQw4w9WgXcQ").kind, "youtube");
  assert.equal(convert("https://example.com/stage.mp4").kind, "direct-video");
  assert.equal(convert("https://vimeo.com/123456"), null);
  assert.equal(convert("http://127.0.0.1/stage.mp4"), null);
});

test("fallbackTitleFromUrl은 파일명과 도메인에서 읽기 좋은 제목을 만든다", () => {
  assert.equal(externalMedia.fallbackTitleFromUrl("https://cdn.example.com/clips/encore_stage-01.mp4"), "encore stage 01");
  assert.equal(externalMedia.fallbackTitleFromUrl("https://www.vimeo.com/"), "vimeo.com");
});

test("POST /api/media(saveMode: link)는 filePath 없이 즉시 201로 저장하고 중복은 409를 반환한다", async () => {
  let createdInput = null;
  let duplicateMatch = null;
  const user = { id: "user-1", role: "EDITOR", secretMode: false };

  const loadRoute = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => user,
      unauthorized: () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    },
    "@/lib/prisma": {
      prisma: {
        downloadJob: { findFirst: async () => null },
        media: {
          findMany: async () => [
            { id: "m-link", title: "링크 영상", type: "VIDEO", filePath: "", thumbnailPath: null, sourceUrl: "https://youtu.be/dQw4w9WgXcQ", memo: null, recordedAt: null, createdAt: new Date(), viewCount: 0, isHidden: false, userId: "user-1", durationSec: 180, width: null, height: null, fileSize: null, person: null, tags: [] },
            { id: "m-local", title: "로컬 영상", type: "VIDEO", filePath: "/media/local.mp4", thumbnailPath: "/media/local.jpg", sourceUrl: "https://example.com/local.mp4", memo: null, recordedAt: null, createdAt: new Date(), viewCount: 3, isHidden: false, userId: "user-1", durationSec: 90, width: 1920, height: 1080, fileSize: 1024, person: null, tags: [] },
          ],
        },
      },
    },
    "@/lib/media-db": {
      findDuplicateMedia: async () => duplicateMatch,
      createMediaWithRelations: async input => {
        createdInput = input;
        return { id: "media-new", ...input };
      },
    },
    "@/lib/download-queue": {
      kickQueue: () => {
        throw new Error("link 모드에서는 다운로드 대기열을 실행하면 안 됩니다.");
      },
    },
    "@/lib/external-metadata": {
      fetchQuickLinkMetadata: async () => ({
        title: "테스트 무대 직캠",
        thumbnailUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        durationSec: 213,
        publishedDate: "2026-10-01",
      }),
      fetchYouTubeChaptersFast: async () => [],
      youtubeFallbackThumbnail: id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    },
  });

  const route = loadRoute("app/api/media/route.ts");

  const createReq = new Request("http://localhost/api/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: "https://youtu.be/dQw4w9WgXcQ",
      saveMode: "link",
      personName: "아이유",
      tagsString: "직캠, 라이브",
    }),
  });
  const createRes = await route.POST(createReq);
  assert.equal(createRes.status, 201);
  const createBody = await createRes.json();
  assert.equal(createBody.media.id, "media-new");
  assert.equal(createdInput.filePath, "");
  assert.equal(createdInput.fileSize, null);
  assert.equal(createdInput.width, null);
  assert.equal(createdInput.height, null);
  assert.equal(createdInput.title, "테스트 무대 직캠");
  assert.equal(createdInput.thumbnailPath, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(createdInput.durationSec, 213);

  duplicateMatch = { id: "media-new", title: "테스트 무대 직캠", sourceUrl: "https://youtu.be/dQw4w9WgXcQ", isHidden: false, userId: "user-1" };
  const dupRes = await route.POST(new Request("http://localhost/api/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", saveMode: "link" }),
  }));
  assert.equal(dupRes.status, 409);

  const getRes = await route.GET(new Request("http://localhost/api/media?limit=10"));
  assert.equal(getRes.status, 200);
  const list = await getRes.json();
  assert.equal(list.length, 2);
  assert.equal("filePath" in list[0], false);
  assert.equal("filePath" in list[1], false);
  assert.equal(list[0].isExternal, true);
  assert.equal(list[1].isExternal, false);
});

test("다음 영상 자동 재생 주소는 목록·시작 시각·앵커를 보존한다", () => {
  const next = externalMedia.continuationHref("/play/next?playlist=one&t=15#scene");
  assert.equal(next, "/play/next?playlist=one&t=15&autoplay=1#scene");
  assert.equal(externalMedia.continuationHref(next), next);
  assert.equal(externalMedia.continuationHref("/play/next"), "/play/next?autoplay=1");
});
