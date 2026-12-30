const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { modules, root } = require("./helpers.cjs");

// 최소 유효 1x1 PNG 바이트
const SAMPLE_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf0000000300015b29e8d30000000049454e44ae426082",
  "hex",
);

test("외부 이미지 URL 승격(X name=orig) 및 HTML 고화질 후보 추출이 잡이미지·중복을 걸러낸다", () => {
  const sources = modules()("lib/person-photo-sources.ts");
  assert.equal(
    sources.upgradeExternalPhotoUrl("https://pbs.twimg.com/media/Gb12345?format=jpg&name=small"),
    "https://pbs.twimg.com/media/Gb12345?format=jpg&name=orig",
  );
  assert.equal(
    sources.upgradeExternalPhotoUrl("http://postfiles.pstatic.net/MjAyNjEy/a.jpg"),
    "https://postfiles.pstatic.net/MjAyNjEy/a.jpg",
  );

  const html = `
    <html>
      <head>
        <title>아린 <b>공항</b> 직찍</title>
        <meta property="og:image" content="https://cdn.example.com/hero.jpg" />
      </head>
      <body>
        <img src="https://cdn.example.com/favicon.ico" />
        <img src="data:image/png;base64,AAAA" />
        <img src="/icons/logo_small.svg" />
        <img src="https://cdn.example.com/tiny.jpg" width="64" height="64" />
        <img data-srcset="/img/small.jpg 400w, /img/large.jpg 1600w" alt="무대 컷" />
        <img data-original="https://pbs.twimg.com/media/XYZ?format=jpg&name=medium" alt="트위터 직찍" />
        <img src="https://cdn.example.com/hero.jpg" alt="중복" />
      </body>
    </html>
  `;
  const candidates = sources.extractImageCandidatesFromHtml(html, "https://fan.example.com/post/1");
  assert.deepEqual(candidates.map(c => c.imageUrl), [
    "https://cdn.example.com/hero.jpg",
    "https://fan.example.com/img/large.jpg",
    "https://pbs.twimg.com/media/XYZ?format=jpg&name=orig",
  ]);
  assert.equal(candidates[0].title, "아린 공항 직찍");
  assert.equal(candidates[1].title, "무대 컷");
});

test("fetchSafeExternalImage는 사설 IP·DNS 리바인딩·사설 리다이렉트·비이미지 응답을 차단한다", async () => {
  const sources = modules()("lib/person-photo-sources.ts");
  const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const privateLookup = async () => [{ address: "10.0.0.12", family: 4 }];

  await assert.rejects(
    () => sources.fetchSafeExternalImage("http://127.0.0.1/secret.jpg", { lookupImpl: publicLookup }),
    /로컬|내부/,
  );

  await assert.rejects(
    () => sources.fetchSafeExternalImage("https://rebind.example.com/a.jpg", { lookupImpl: privateLookup }),
    /허용되지 않은 네트워크/,
  );

  await assert.rejects(
    () => sources.fetchSafeExternalImage("https://good.example.com/redirect", {
      lookupImpl: publicLookup,
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: "http://192.168.0.10/nas.jpg" } }),
    }),
    /로컬|내부/,
  );

  await assert.rejects(
    () => sources.fetchSafeExternalImage("https://good.example.com/not-image", {
      lookupImpl: publicLookup,
      fetchImpl: async () => new Response("<html>not an image</html>", { status: 200, headers: { "content-type": "text/html" } }),
    }),
    /이미지가 아닙니다/,
  );

  const ok = await sources.fetchSafeExternalImage("https://good.example.com/ok.png", {
    lookupImpl: publicLookup,
    fetchImpl: async () => new Response(SAMPLE_PNG, { status: 200, headers: { "content-type": "image/png" } }),
  });
  assert.equal(ok.contentType, "image/png");
  assert.equal(ok.bytes.length, SAMPLE_PNG.length);
});

test("searchNaverImages는 API 키 미설정 시 graceful fallback을, 설정 시 정규화된 결과를 반환한다", async () => {
  const prevId = process.env.NAVER_CLIENT_ID;
  const prevSecret = process.env.NAVER_CLIENT_SECRET;
  try {
    delete process.env.NAVER_CLIENT_ID;
    delete process.env.NAVER_CLIENT_SECRET;
    const sources = modules()("lib/person-photo-sources.ts");
    const unconfigured = await sources.searchNaverImages("아린 고화질");
    assert.equal(unconfigured.configured, false);
    assert.deepEqual(unconfigured.items, []);

    process.env.NAVER_CLIENT_ID = "test-id";
    process.env.NAVER_CLIENT_SECRET = "test-secret";
    const calls = [];
    const configured = await sources.searchNaverImages("아린 고화질", {
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), headers: init?.headers });
        return new Response(JSON.stringify({
          total: 120,
          start: 1,
          items: [
            {
              title: "<b>아린</b> 고화질 화보",
              link: "http://postfiles.pstatic.net/img1.jpg",
              thumbnail: "http://search.pstatic.net/thumb1.jpg",
              sizewidth: "1200",
              sizeheight: "1800",
            },
            {
              title: "내부망 차단 대상",
              link: "http://127.0.0.1/bad.jpg",
            },
          ],
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    assert.equal(configured.configured, true);
    assert.equal(configured.total, 120);
    assert.equal(configured.items.length, 1);
    assert.equal(configured.items[0].title, "아린 고화질 화보");
    assert.equal(configured.items[0].imageUrl, "https://postfiles.pstatic.net/img1.jpg");
    assert.equal(configured.items[0].width, 1200);
    assert.equal(configured.items[0].height, 1800);
    assert.match(calls[0].url, /^https:\/\/naverapihub\.apigw\.ntruss\.com\/search\/v1\/image\?/);
    assert.equal(calls[0].headers["X-NCP-APIGW-API-KEY-ID"], "test-id");

    // 구 개발자센터 키(API HUB 401 시 기존 openapi.naver.com 폴백)
    const fallbackUrls = [];
    const fallback = await sources.searchNaverImages("아린", {
      fetchImpl: async url => {
        fallbackUrls.push(String(url));
        if (String(url).includes("naverapihub.apigw.ntruss.com")) {
          return new Response("unauthorized", { status: 401 });
        }
        return new Response(JSON.stringify({ total: 1, start: 1, items: [{ title: "ok", link: "https://cdn.example.com/a.jpg" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    assert.equal(fallbackUrls.length, 2);
    assert.match(fallbackUrls[1], /^https:\/\/openapi\.naver\.com\/v1\/search\/image\?/);
    assert.equal(fallback.items.length, 1);

    // 서버 15분 캐시 및 동시 요청 병합 검증 (전역 fetch 모킹)
    const origFetch = global.fetch;
    let liveFetchCount = 0;
    try {
      sources.clearNaverImageSearchCache();
      global.fetch = async () => {
        liveFetchCount++;
        return new Response(JSON.stringify({ total: 1, start: 1, items: [{ title: "캐시테스트", link: "https://cdn.example.com/c.jpg" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };
      const [r1, r2] = await Promise.all([sources.searchNaverImages("엔믹스"), sources.searchNaverImages("엔믹스")]);
      const r3 = await sources.searchNaverImages("엔믹스");
      assert.equal(liveFetchCount, 1);
      assert.equal(r1.items.length, 1);
      assert.equal(r2.items.length, 1);
      assert.equal(r3.cached, true);
    } finally {
      global.fetch = origFetch;
      sources.clearNaverImageSearchCache();
    }
  } finally {
    if (prevId === undefined) delete process.env.NAVER_CLIENT_ID; else process.env.NAVER_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.NAVER_CLIENT_SECRET; else process.env.NAVER_CLIENT_SECRET = prevSecret;
  }
});

test("savePersonPhotoBuffer는 매직 넘버 검증·파일 저장·sha256 중복 차단을 수행한다", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "person-photos-test-"));
  const rows = [];
  const fakePrisma = {
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (strings, ...values) => {
      const sql = strings.join("?");
      if (sql.includes("sha256")) {
        const [personId, sha256] = values;
        return rows.filter(r => r.personId === personId && r.sha256 === sha256);
      }
      return [];
    },
    $executeRaw: async (strings, ...values) => {
      const sql = strings.join("?");
      if (sql.includes("INSERT INTO \"PersonPhoto\"")) {
        rows.push({
          id: values[0], personId: values[1], userId: values[2], filePath: values[3],
          width: values[4], height: values[5], fileSize: values[6], category: values[7],
          caption: values[8], takenAt: values[9], sourceUrl: values[10], sourcePageUrl: values[11],
          sha256: values[12], createdAt: values[13],
        });
      }
      return 1;
    },
  };

  try {
    const photosMod = modules({
      "@/lib/prisma": { prisma: fakePrisma },
      "@/lib/media-files": {
        PUBLIC_MEDIA_DIR: tmpRoot,
        resolveMediaPath: stored => stored.startsWith("/media/") ? path.join(tmpRoot, stored.slice("/media/".length)) : stored,
      },
    })("lib/person-photos.ts");

    await assert.rejects(
      () => photosMod.savePersonPhotoBuffer({ personId: "p1", userId: "u1", bytes: Buffer.from("not an image") }),
      /JPG, PNG, WebP, GIF/,
    );

    const first = await photosMod.savePersonPhotoBuffer({
      personId: "p1",
      userId: "u1",
      bytes: SAMPLE_PNG,
      category: "fancam",
      caption: "첫 직찍",
      takenAt: "2026-12-30",
    });
    assert.equal(first.duplicate, false);
    assert.equal(first.photo.category, "fancam");
    assert.equal(first.photo.width, 1);
    assert.equal(first.photo.height, 1);
    assert.equal(rows.length, 1);

    const second = await photosMod.savePersonPhotoBuffer({
      personId: "p1",
      userId: "u2",
      bytes: SAMPLE_PNG,
      category: "sns",
    });
    assert.equal(second.duplicate, true);
    assert.equal(second.photo.id, first.photo.id);
    assert.equal(rows.length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("사진 수정·삭제는 본인과 관리자만 허용하고 대표 프로필 지정은 관리자 전용이다", async () => {
  const sampleRow = {
    id: "ph1",
    personId: "p1",
    userId: "u-owner",
    filePath: "/media/person-photos/p1/ph1.png",
    width: 800,
    height: 1200,
    fileSize: 1000,
    category: "fancam",
    caption: "원본",
    takenAt: null,
    sourceUrl: null,
    sourcePageUrl: null,
    sha256: "abc",
    createdAt: "2026-12-30T00:00:00.000Z",
  };

  const makeItemRoute = user => modules({
    "@/lib/api-auth": {
      getSessionUser: async () => user,
      isAdmin: u => u?.role === "ADMIN",
      unauthorized: () => new Response(null, { status: 401 }),
      forbidden: () => new Response(null, { status: 403 }),
      notFound: () => new Response(null, { status: 404 }),
    },
    "@/lib/person-photos": {
      getPersonPhotoRow: async () => sampleRow,
      canAccessPersonPhotos: async () => true,
      canEditPersonPhoto: (u, row) => Boolean(u && (u.role === "ADMIN" || row.userId === u.id)),
      updatePersonPhoto: async () => ({ ...sampleRow, caption: "수정됨", src: "", thumbSrc: "" }),
      deletePersonPhoto: async () => true,
      isWithinPersonPhotoRoot: () => true,
      PERSON_PHOTO_FORMATS: [],
    },
  })("app/api/persons/[id]/photos/[photoId]/route.ts");

  const params = { params: Promise.resolve({ id: "p1", photoId: "ph1" }) };

  assert.equal((await makeItemRoute(null).DELETE(new Request("http://localhost"), params)).status, 401);
  assert.equal((await makeItemRoute({ id: "u-other", role: "USER" }).DELETE(new Request("http://localhost"), params)).status, 403);
  assert.equal((await makeItemRoute({ id: "u-owner", role: "USER" }).DELETE(new Request("http://localhost"), params)).status, 200);
  assert.equal((await makeItemRoute({ id: "u-admin", role: "ADMIN" }).DELETE(new Request("http://localhost"), params)).status, 200);

  const profileRoute = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "u-owner", role: "USER" }),
      isAdmin: u => u?.role === "ADMIN",
      forbidden: () => new Response(null, { status: 403 }),
      notFound: () => new Response(null, { status: 404 }),
    },
    "@/lib/person-photos": {
      getPersonPhotoRow: async () => sampleRow,
      isWithinPersonPhotoRoot: () => true,
    },
  })("app/api/persons/[id]/photos/[photoId]/profile/route.ts");

  assert.equal((await profileRoute.POST(new Request("http://localhost", { method: "POST" }), params)).status, 403);
});

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

test("HTML 후보 추출은 이름에 icon·logo가 섞인 사진을 빼지 않고 쉼표가 든 srcset·자리 표시 그림을 바르게 읽는다", () => {
  const { extractImageCandidatesFromHtml } = modules()("lib/person-photo-sources.ts");
  const urls = html => extractImageCandidatesFromHtml(html, "https://a.example.com/p").map(c => c.imageUrl);
  assert.deepEqual(urls('<img src="/iconic-look.jpg">'), ["https://a.example.com/iconic-look.jpg"]);
  assert.deepEqual(urls('<img src="https://cdn.pixels.com/a.jpg">'), ["https://cdn.pixels.com/a.jpg"]);
  assert.deepEqual(urls('<img src="/img/logo_small.png"><img src="/icons/home.png"><img src="/pixel.gif">'), []);
  assert.deepEqual(
    urls('<img srcset="https://c.example.com/w_400,h_300/a.jpg 400w, https://c.example.com/w_1600,h_900/a.jpg 1600w">'),
    ["https://c.example.com/w_1600,h_900/a.jpg"],
  );
  assert.deepEqual(urls('<img srcset="/s.jpg 400w,/l.jpg 1600w">'), ["https://a.example.com/l.jpg"]);
  assert.deepEqual(urls('<img srcset="data:image/gif;base64,R0lGOD 1w" data-src="/real.jpg">'), ["https://a.example.com/real.jpg"]);
  assert.deepEqual(urls('<img src="/blur.jpg" data-lazy-src="/real.jpg">'), ["https://a.example.com/real.jpg"]);
});

test("외부 사진 요청은 AVIF를 달라고 하지 않고 한글 옛 파일 이름·잘못된 리다이렉트를 견딘다", async () => {
  const sources = modules()("lib/person-photo-sources.ts");
  const { PersonPhotoError } = modules()("lib/person-photos.ts");
  let accept = "";
  const image = async (_url, init) => { accept = init.headers.Accept; return new Response(SAMPLE_PNG); };
  await sources.fetchSafeExternalImage("https://a.example.com/x.png", { lookupImpl: publicLookup, fetchImpl: image });
  assert.doesNotMatch(accept, /avif/);
  const direct = await sources.extractImagesFromUrl("https://a.example.com/%C7%D1.png", { lookupImpl: publicLookup, fetchImpl: image });
  assert.doesNotMatch(accept, /avif/);
  assert.equal(direct.kind, "image");
  assert.equal(direct.items.length, 1);
  await assert.rejects(
    () => sources.fetchSafeExternalImage("https://a.example.com/x", {
      lookupImpl: publicLookup,
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: "http://[" } }),
    }),
    error => error.name === PersonPhotoError.name && error.status === 502,
  );
});

test("네이버 블로그는 모바일 주소로 읽어 큰 사진을 찾고 EUC-KR 문서의 제목을 바르게 읽는다", async () => {
  const sources = modules()("lib/person-photo-sources.ts");
  const requested = [];
  const blog = await sources.extractImagesFromUrl("https://blog.naver.com/fan/123", {
    lookupImpl: publicLookup,
    fetchImpl: async url => {
      requested.push(String(url));
      return new Response('<title>글</title><img src="https://mblogthumb-phinf.pstatic.net/a/b.jpg?type=w80_blur" data-lazy-src="https://mblogthumb-phinf.pstatic.net/a/b.jpg?type=w800">');
    },
  });
  assert.deepEqual(requested, ["https://m.blog.naver.com/fan/123"]);
  assert.deepEqual(blog.items.map(i => i.imageUrl), ["https://postfiles.pstatic.net/a/b.jpg?type=w3840"]);

  const eucKr = Buffer.concat([Buffer.from("<title>"), Buffer.from("b0f8c7d7", "hex"), Buffer.from('</title><img src="/a.jpg">')]);
  const page = await sources.extractImagesFromUrl("https://news.example.com/1", {
    lookupImpl: publicLookup,
    fetchImpl: async () => new Response(eucKr, { headers: { "content-type": "text/html; charset=euc-kr" } }),
  });
  assert.equal(page.items[0].title, "공항");
});

test("숨긴 영상만 있는 인물의 사진 정보는 볼 권한이 있을 때만 목록으로 나온다", async () => {
  const photosMod = modules({
    "@/lib/prisma": { prisma: {
      $executeRawUnsafe: async () => 0,
      $queryRaw: async () => [{ id: "ph1", personId: "p1", caption: "비밀 메모", category: "sns", createdAt: "2026-12-30" }],
      // 영상 10개가 모두 숨김: 조건이 붙은(보이는 영상) 수는 0, 전체는 10
      media: { count: async ({ where }) => (where.AND ? 0 : 10) },
    } },
  })("lib/person-photos.ts");
  assert.equal(await photosMod.listVisiblePersonPhotos(null, "p1"), null);
  assert.equal(await photosMod.listVisiblePersonPhotos({ id: "a", role: "ADMIN", secretMode: false }, "p1"), null);
  assert.equal(await photosMod.listVisiblePersonPhotos({ id: "u", role: "USER", secretMode: true }, "p1"), null);
  assert.equal((await photosMod.listVisiblePersonPhotos({ id: "a", role: "ADMIN", secretMode: true }, "p1"))[0].caption, "비밀 메모");
  assert.match(fs.readFileSync(path.join(root, "app/persons/[id]/page.tsx"), "utf8"), /listVisiblePersonPhotos\(user, id\)/);
});

test("4천만 화소가 넘거나 12MB가 넘는 사진도 목록용으로 줄인다", async () => {
  const sharp = require("sharp");
  const { resizeThumbnail } = modules()("lib/resize-thumbnail.ts");
  const { PHOTO_RESIZE_LIMITS } = modules()("lib/person-photos.ts");
  const large = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: "#c33" } }).jpeg().toBuffer();
  assert.equal(await resizeThumbnail(large, 480), null);
  const small = await resizeThumbnail(large, 480, false, PHOTO_RESIZE_LIMITS);
  assert.equal((await sharp(small).metadata()).width, 480);
  const heavy = await sharp({ create: { width: 2100, height: 2100, channels: 3, background: "#3c3" } }).png({ compressionLevel: 0 }).toBuffer();
  assert.ok(heavy.length > 12 * 1024 * 1024);
  assert.equal((await sharp(await resizeThumbnail(heavy, 480, false, PHOTO_RESIZE_LIMITS)).metadata()).width, 480);
});

test("여러 장 저장은 실패한 순번을 알려 주고 안내 문구에 실패를 빠뜨리지 않는다", async () => {
  const { PersonPhotoError } = modules()("lib/person-photos.ts");
  const route = modules({
    "@/lib/prisma": { prisma: { person: { findUnique: async () => ({ id: "p1" }) } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "u1", role: "USER" }), unauthorized: () => null, notFound: () => null },
    "@/lib/person-photo-sources": { fetchSafeExternalImage: async url => {
      if (url.includes("bad")) throw new PersonPhotoError("원본을 받지 못했습니다.", 502);
      return { bytes: SAMPLE_PNG, finalUrl: url };
    } },
    "@/lib/person-photos": {
      PersonPhotoError,
      canAccessPersonPhotos: async () => true,
      savePersonPhotoBuffer: async ({ bytes }) => {
        if (!bytes.length || bytes[0] !== 0x89) throw new PersonPhotoError("JPG, PNG, WebP, GIF 사진만 저장할 수 있습니다.");
        return { photo: { id: "x" }, duplicate: false };
      },
    },
  })("app/api/persons/[id]/photos/route.ts");
  const params = { params: Promise.resolve({ id: "p1" }) };

  const form = new FormData();
  form.append("files", new File([SAMPLE_PNG], "a.png"));
  form.append("files", new File(["heic"], "b.heic"));
  const uploaded = await (await route.POST(new Request("http://localhost", { method: "POST", body: form }), params)).json();
  assert.equal(uploaded.photos.length, 1);
  assert.deepEqual(uploaded.failedIndexes, [1]);

  const saved = await (await route.POST(new Request("http://localhost", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ imageUrl: "https://a.example.com/bad.jpg" }, { imageUrl: "https://a.example.com/ok.jpg" }] }),
  }), params)).json();
  assert.deepEqual(saved.failedIndexes, [0]);

  const { photoSaveMessage } = modules()("lib/person-photo-shared.ts");
  assert.deepEqual(photoSaveMessage({ added: 2, duplicates: 0, failed: 0 }), { text: "2장을 사진첩에 저장했습니다.", type: "success" });
  assert.deepEqual(photoSaveMessage({ added: 0, duplicates: 3, failed: 0 }), { text: "이미 있는 3장은 건너뛰었습니다.", type: "info" });
  assert.deepEqual(photoSaveMessage({ added: 1, duplicates: 1, failed: 2, reason: "형식이 다릅니다." }), {
    text: "1장을 사진첩에 저장했습니다. 이미 있는 1장은 건너뛰었습니다. 2장은 저장하지 못했습니다: 형식이 다릅니다.",
    type: "error",
  });
});

test("크게 보기는 화면 전체에 뜨도록 body에 붙이고 흐림 효과를 쓰지 않는다", () => {
  const gallery = fs.readFileSync(path.join(root, "components/PersonPhotoGallery.tsx"), "utf8");
  // .person-page의 등장 애니메이션이 transform을 남겨, 그 안의 position: fixed는 화면이 아니라 페이지에 맞춰진다
  assert.match(gallery, /createPortal\(/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "components/PersonPhotoGallery.module.css"), "utf8"), /backdrop-filter/);
});
