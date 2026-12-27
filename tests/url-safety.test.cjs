const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const { normalizeExternalMediaUrl, normalizeExternalThumbnailUrl, validateExternalMediaUrl } = modules()("lib/url-safety.ts");

test("Bilibili 다국어 경로(/zh-Hans, /zh-Hant, /en 등)를 정규화한다", () => {
  assert.equal(
    normalizeExternalMediaUrl("https://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL/?share_source=copy_web"),
    "https://www.bilibili.com/video/BV1isxvzVEmL/?share_source=copy_web",
  );
  assert.equal(
    normalizeExternalMediaUrl("https://m.bilibili.com/zh-Hant/video/BV1isxvzVEmL?p=2"),
    "https://m.bilibili.com/video/BV1isxvzVEmL?p=2",
  );
  assert.equal(
    normalizeExternalMediaUrl("https://bilibili.com/en/video/av170001/"),
    "https://bilibili.com/video/av170001/",
  );
  assert.equal(
    normalizeExternalMediaUrl("https://www.bilibili.com/zh-Hans/bangumi/play/ep123456"),
    "https://www.bilibili.com/bangumi/play/ep123456",
  );

  const checked = validateExternalMediaUrl("https://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL/?share_source=copy_web");
  assert.deepEqual(checked, {
    ok: true,
    url: "https://www.bilibili.com/video/BV1isxvzVEmL/?share_source=copy_web",
  });
});

test("Bilibili hdslb http 썸네일을 https로 승격하고 다른 호스트는 유지한다", () => {
  assert.equal(
    normalizeExternalThumbnailUrl("http://i0.hdslb.com/bfs/archive/fe4d6222ec57ed85a323ed01aef491c6760445e5.jpg"),
    "https://i0.hdslb.com/bfs/archive/fe4d6222ec57ed85a323ed01aef491c6760445e5.jpg",
  );
  assert.equal(
    normalizeExternalThumbnailUrl("https://i0.hdslb.com/bfs/archive/test.jpg"),
    "https://i0.hdslb.com/bfs/archive/test.jpg",
  );
  assert.equal(
    normalizeExternalThumbnailUrl("http://example.com/thumb.jpg"),
    "http://example.com/thumb.jpg",
  );
});

test("정규화 대상이 아닌 주소와 보안 차단은 기존 동작을 유지한다", () => {
  assert.equal(
    normalizeExternalMediaUrl("https://www.bilibili.com/video/BV1isxvzVEmL/"),
    "https://www.bilibili.com/video/BV1isxvzVEmL/",
  );
  assert.equal(
    normalizeExternalMediaUrl("https://www.bilibili.tv/en/video/4791234567"),
    "https://www.bilibili.tv/en/video/4791234567",
  );
  assert.equal(
    normalizeExternalMediaUrl("https://www.bilibili.com/v/music/live"),
    "https://www.bilibili.com/v/music/live",
  );
  assert.equal(
    normalizeExternalMediaUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  assert.equal(validateExternalMediaUrl("http://127.0.0.1/zh-Hans/video/BV1isxvzVEmL").ok, false);
  assert.equal(validateExternalMediaUrl("ftp://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL").ok, false);
});

test("downloader의 getMetadata와 fetchChapters는 정규화된 Bilibili 주소와 https 썸네일을 반환한다", async () => {
  const seenUrls = [];
  const downloader = modules({
    child_process: {
      spawn: () => { throw new Error("unexpected spawn"); },
      execFile: (_cmd, args, _opts, cb) => {
        const callback = typeof _opts === "function" ? _opts : cb;
        seenUrls.push(args[args.length - 1]);
        callback(null, {
          stdout: JSON.stringify({
            title: "테스트 영상",
            thumbnail: "http://i0.hdslb.com/bfs/archive/thumb.jpg",
            duration: 194,
            chapters: [{ title: "파트 1", start_time: 0, end_time: 60 }],
          }),
          stderr: "",
        });
      },
    },
    "ffmpeg-static": null,
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: "D:/tmp/public/media" },
    "@/lib/media-storage": {
      assertDownloadStorage: async () => {},
      downloadDirectory: async () => "D:/tmp/public/media",
      DownloadStorageFullError: class extends Error {},
      isFolderReachable: async () => true,
      isNetworkPath: () => false,
      isStorageFullError: () => false,
      StorageUnavailableError: class extends Error {},
    },
  })("lib/downloader.ts");

  const meta = await downloader.getMetadata("https://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL/?share_source=copy_web");
  assert.equal(meta.title, "테스트 영상");
  assert.equal(meta.thumbnailUrl, "https://i0.hdslb.com/bfs/archive/thumb.jpg");
  const chapters = await downloader.fetchChapters("https://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL/?share_source=copy_web");
  assert.equal(chapters.length, 1);
  assert.deepEqual(seenUrls, [
    "https://www.bilibili.com/video/BV1isxvzVEmL/?share_source=copy_web",
    "https://www.bilibili.com/video/BV1isxvzVEmL/?share_source=copy_web",
  ]);
});

test("POST /api/media는 Bilibili http 썸네일을 https로 승격하고 공개 http 썸네일은 생략하며 내부망 썸네일은 차단한다", async () => {
  const createdJobs = [];
  const route = modules({
    "@/lib/prisma": {
      prisma: {
        downloadJob: {
          create: async ({ data }) => {
            createdJobs.push(data);
            return { id: `job-${createdJobs.length}`, ...data };
          },
          findFirst: async () => null,
        },
      },
    },
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "u1", role: "USER" }),
      unauthorized: () => Response.json({ error: "unauthorized" }, { status: 401 }),
    },
    "@/lib/media-db": {
      createMediaWithRelations: async () => { throw new Error("unexpected"); },
      findDuplicateMedia: async () => null,
    },
    "@/lib/download-queue": {
      findActiveDownloadByUrl: async () => null,
      kickQueue: () => {},
    },
    "@/lib/media-visibility": {
      canViewMedia: () => true,
      visibleMediaWhere: () => ({}),
    },
    "@/lib/external-metadata": {
      fetchQuickLinkMetadata: async () => null,
      fetchYouTubeChaptersFast: async () => [],
      youtubeFallbackThumbnail: () => null,
    },
    "@/lib/library-query": { toLibraryItem: x => x },
    "@/lib/media-markers": { saveChaptersIfUntouched: async () => {} },
  })("app/api/media/route.ts");

  const makeReq = body => new Request("http://localhost/api/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  // 1) Bilibili http 썸네일 → https 승격 및 정규화 URL 저장
  const res1 = await route.POST(makeReq({
    url: "https://www.bilibili.com/zh-Hans/video/BV1RvyuzLEvh/?share_source=copy_web",
    title: "Bilibili Test",
    thumbnailUrl: "http://i0.hdslb.com/bfs/archive/fe4d6222ec57ed85a323ed01aef491c6760445e5.jpg",
  }));
  assert.equal(res1.status, 202);
  assert.equal(createdJobs[0].url, "https://www.bilibili.com/video/BV1RvyuzLEvh/?share_source=copy_web");
  assert.equal(createdJobs[0].thumbnailUrl, "https://i0.hdslb.com/bfs/archive/fe4d6222ec57ed85a323ed01aef491c6760445e5.jpg");

  // 2) 기타 공개 http 썸네일 → 등록은 허용하되 썸네일만 생략
  const res2 = await route.POST(makeReq({
    url: "https://example.com/video/123",
    title: "Other Site",
    thumbnailUrl: "http://cdn.example.com/thumb.jpg",
  }));
  assert.equal(res2.status, 202);
  assert.equal(createdJobs[1].thumbnailUrl, null);

  // 3) 내부망/비허용 스킴 썸네일 → 400 차단 유지
  const res3 = await route.POST(makeReq({
    url: "https://example.com/video/456",
    thumbnailUrl: "http://127.0.0.1/secret.jpg",
  }));
  assert.equal(res3.status, 400);
});

test("resolveExternalMediaUrl는 b23.tv 단축 링크를 정규화된 bilibili.com 주소로 풀고 임의·내부망 리다이렉트를 차단한다", async () => {
  const { resolveExternalMediaUrl, isBilibiliShortUrl } = modules()("lib/url-safety.ts");
  const { sameVideoUrl } = modules()("lib/media-url.ts");
  const { getFriendlyErrorMessage } = modules()("lib/download-errors.ts");

  assert.equal(isBilibiliShortUrl("https://b23.tv/C5aXsUM"), true);
  assert.equal(isBilibiliShortUrl("https://www.bilibili.com/video/BV1c84y1E7ij"), false);

  // 1) /en/ 경로와 추적 파라미터가 붙은 302 리다이렉트 → 깔끔한 정규화 주소(p=1 제거)
  const resolved1 = await resolveExternalMediaUrl("https://b23.tv/C5aXsUM", {
    fetchImpl: async () => new Response(null, {
      status: 302,
      headers: {
        location: "https://www.bilibili.com/en/video/BV1c84y1E7ij?buvid=abc&p=1&share_source=COPY&timestamp=1798385062",
      },
    }),
  });
  assert.equal(resolved1, "https://www.bilibili.com/video/BV1c84y1E7ij");

  // 2) 멀티파트 영상(p=2)은 파트 번호를 보존
  const resolvedPart2 = await resolveExternalMediaUrl("https://b23.tv/part2", {
    fetchImpl: async () => new Response(null, {
      status: 302,
      headers: {
        location: "https://www.bilibili.com/zh-Hans/video/BV1c84y1E7ij?p=2&share_source=COPY",
      },
    }),
  });
  assert.equal(resolvedPart2, "https://www.bilibili.com/video/BV1c84y1E7ij?p=2");

  // 3) 내부망 또는 비-Bilibili 호스트로의 리다이렉트는 따라가지 않음 (SSRF/오픈리다이렉트 차단)
  const blockedInternal = await resolveExternalMediaUrl("https://b23.tv/evil1", {
    fetchImpl: async () => new Response(null, {
      status: 302,
      headers: { location: "http://127.0.0.1:8080/admin" },
    }),
  });
  assert.equal(blockedInternal, "https://b23.tv/evil1");

  const blockedThirdParty = await resolveExternalMediaUrl("https://b23.tv/evil2", {
    fetchImpl: async () => new Response(null, {
      status: 302,
      headers: { location: "https://evil.example.com/video/BV1c84y1E7ij" },
    }),
  });
  assert.equal(blockedThirdParty, "https://b23.tv/evil2");

  // 4) 추적 파라미터가 달라도 같은 Bilibili 영상(동일 파트)은 중복으로 판정하고, 다른 파트는 구분
  const same = sameVideoUrl(resolved1);
  assert.equal(same.matches("https://www.bilibili.com/en/video/BV1c84y1E7ij?share_source=copy_web&p=1"), true);
  assert.equal(same.matches("https://www.bilibili.com/video/BV1c84y1E7ij?p=2"), false);

  // 5) Bilibili HTTP 412 및 중국어 제한 오류 메시지 변환
  assert.match(getFriendlyErrorMessage("yt-dlp failed: HTTP Error 412: Precondition Failed"), /HTTP 412/);
  assert.match(getFriendlyErrorMessage("yt-dlp failed: Bilibili said: 抱歉您所在地区不可观看"), /지역 제한/);
  assert.match(getFriendlyErrorMessage("yt-dlp failed: Bilibili said: 该视频仅限大会员"), /로그인·회원 전용/);
  assert.match(getFriendlyErrorMessage("yt-dlp failed: Requested format is not available"), /선택한 화질 포맷/);
});

test("buildYtDlpFormatArgs는 세로 직캠과 DASH 전용 사이트에서도 실패하지 않도록 짧은 변 기준(-S res:N)을 사용한다", () => {
  const { buildYtDlpFormatArgs } = modules()("lib/downloader.ts");

  assert.deepEqual(buildYtDlpFormatArgs("best", true), {
    formatArg: ["-f", "bestvideo+bestaudio/best"],
    sortArg: ["-S", "res,fps,vcodec:h264,acodec:aac"],
  });
  assert.deepEqual(buildYtDlpFormatArgs("480p", true), {
    formatArg: ["-f", "bestvideo+bestaudio/best"],
    sortArg: ["-S", "res:480,fps,vcodec:h264,acodec:aac"],
  });
  assert.deepEqual(buildYtDlpFormatArgs("720p", true), {
    formatArg: ["-f", "bestvideo+bestaudio/best"],
    sortArg: ["-S", "res:720,fps,vcodec:h264,acodec:aac"],
  });
  assert.deepEqual(buildYtDlpFormatArgs("1080p", true), {
    formatArg: ["-f", "bestvideo+bestaudio/best"],
    sortArg: ["-S", "res:1080,fps,vcodec:h264,acodec:aac"],
  });
  assert.deepEqual(buildYtDlpFormatArgs("audio", true), {
    formatArg: ["-f", "bestaudio/best", "--extract-audio", "--audio-format", "mp3"],
    sortArg: [],
  });
  assert.deepEqual(buildYtDlpFormatArgs("480p", false).sortArg, ["-S", "res:480"]);
});
