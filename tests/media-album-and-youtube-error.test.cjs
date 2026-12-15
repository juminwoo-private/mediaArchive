const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("describeYouTubeEmbedError는 오류 코드별 원인과 재시도 가능 여부를 구분한다", () => {
  const { describeYouTubeEmbedError } = modules({})("lib/external-media.ts");

  const r101 = describeYouTubeEmbedError(101);
  assert.equal(r101.reason, "restricted");
  assert.equal(r101.retryable, false);
  assert.match(r101.message, /101/);

  const r150 = describeYouTubeEmbedError(150);
  assert.equal(r150.reason, "restricted");
  assert.equal(r150.retryable, false);
  assert.match(r150.message, /150/);

  const r100 = describeYouTubeEmbedError(100);
  assert.equal(r100.reason, "unavailable");
  assert.equal(r100.retryable, false);
  assert.match(r100.message, /100/);

  const r5 = describeYouTubeEmbedError(5);
  assert.equal(r5.reason, "player");
  assert.equal(r5.retryable, true);
  assert.match(r5.message, /5/);

  const r2 = describeYouTubeEmbedError(2);
  assert.equal(r2.reason, "invalid");
  assert.equal(r2.retryable, false);
  assert.match(r2.message, /2/);

  const r153 = describeYouTubeEmbedError(153);
  assert.equal(r153.reason, "referrer");
  assert.equal(r153.retryable, true);
  assert.match(r153.message, /153/);

  const unknown = describeYouTubeEmbedError(undefined);
  assert.equal(unknown.reason, "unknown");
  assert.equal(unknown.retryable, true);
});

test("extractSongQueryCandidates는 곡명-가수 역순과 가수-곡명 정순 제목 모두에서 곡명 후보를 추출한다", () => {
  const { extractSongQueryCandidates } = modules({})("lib/media-album.ts");

  const kbsTitle = "Lovesick - 채령(ITZY) [뮤직뱅크/Music Bank] | KBS 261120 방송";
  const fromKbs = extractSongQueryCandidates(kbsTitle, null, "잇지");
  assert.equal(fromKbs[0]?.toLowerCase(), "lovesick", `expected lovesick first in ${JSON.stringify(fromKbs)}`);

  const sbsTitle = "DESERVE - BABYMONSTER | SBS 261025 방송";
  const fromSbs = extractSongQueryCandidates(sbsTitle, null, "베이비몬스터");
  assert.equal(fromSbs[0]?.toLowerCase(), "deserve", `expected deserve first in ${JSON.stringify(fromSbs)}`);

  const mcdTitle = "[추석 특집] BABYMONSTER (베이비몬스터) - MOON #엠카운트다운 EP.946";
  const fromMcd = extractSongQueryCandidates(mcdTitle, null, "베이비몬스터");
  assert.equal(fromMcd[0]?.toLowerCase(), "moon", `expected moon first in ${JSON.stringify(fromMcd)}`);

  const normalTitle = "ITZY - Lovesick [Music Bank]";
  const fromNormal = extractSongQueryCandidates(normalTitle, null, "ITZY");
  assert.equal(fromNormal[0]?.toLowerCase(), "lovesick", `expected lovesick first in ${JSON.stringify(fromNormal)}`);

  const quotedTitle = "[뮤뱅 원테이크 4K HDR] 아일릿 (ILLIT) '체포하겠어' 4K Bonus Ver. @뮤직뱅크 (Music Bank) 261030";
  const fromQuoted = extractSongQueryCandidates(quotedTitle, null, "아일릿");
  assert.equal(fromQuoted[0], "체포하겠어", `expected 체포하겠어 first in ${JSON.stringify(fromQuoted)}`);

  const narrTitle = "소연 (SOYEON) '퇴사할게여 (Narr. 기안84)' Official Music Video";
  const fromNarr = extractSongQueryCandidates(narrTitle, null, "소연");
  assert.equal(fromNarr[0], "퇴사할게여", `expected 퇴사할게여 first in ${JSON.stringify(fromNarr)}`);

  const festivalTitle = "프로미스나인 - WE GO [2026.10.03 2026 입크페스티벌 | 일산 킨텍스]";
  const fromFest = extractSongQueryCandidates(festivalTitle, null, "프로미스나인");
  assert.equal(fromFest[0], "WE GO", `expected WE GO first in ${JSON.stringify(fromFest)}`);

  const waterbombTitle = "BIBI - BUMPA Live at WATERBOMB SEOUL 2026";
  const fromWaterbomb = extractSongQueryCandidates(waterbombTitle, null, "비비");
  assert.equal(fromWaterbomb[0], "BUMPA", `expected BUMPA first in ${JSON.stringify(fromWaterbomb)}`);

  const apostropheTitle = "아일릿 ILLIT 'It’s Me' 2026 위버스콘 페스티벌 Weverse Con 260606";
  const fromApostrophe = extractSongQueryCandidates(apostropheTitle, null, "아일릿");
  assert.equal(fromApostrophe[0], "It's Me", `expected It's Me first in ${JSON.stringify(fromApostrophe)}`);

  const prefixTitle = "260726 하이키 shake it";
  const fromPrefix = extractSongQueryCandidates(prefixTitle, null, "하이키");
  assert.equal(fromPrefix[0], "shake it", `expected shake it first in ${JSON.stringify(fromPrefix)}`);

  const pipeTitle = "[4K] 프로미스나인 (fromis_9)ㅣWE GOㅣ한양대학교 축제ㅣ[2025] 애국한양응원제 : 울림ㅣHUBS";
  const fromPipe = extractSongQueryCandidates(pipeTitle, null, "프로미스나인");
  assert.ok(fromPipe.includes("WE GO"), `expected WE GO in ${JSON.stringify(fromPipe)}`);

  const medleyTitle = "260904 라잇썸 나영 LIGHTSUM NAYOUNG 🎧VIVACE+POSE! @열린음악회";
  const fromMedley = extractSongQueryCandidates(medleyTitle, null, "라잇썸 나영");
  assert.equal(fromMedley[0], "VIVACE", `expected VIVACE first in ${JSON.stringify(fromMedley)}`);
  assert.equal(fromMedley[1], "POSE!", `expected POSE! second in ${JSON.stringify(fromMedley)}`);

  const bracketQuoteTitle = "[4K] 전소미(JEON SOMI) 「DUMB DUMB」 세로 직캠 @카스쿨 페스티벌 2025(CassCool Festival), 250823";
  const fromBracketQuote = extractSongQueryCandidates(bracketQuoteTitle, null, "전소미");
  assert.equal(fromBracketQuote[0], "DUMB DUMB", `expected DUMB DUMB first in ${JSON.stringify(fromBracketQuote)}`);
});

test("lookupVideoAlbum은 원반을 우선 선택하고 일치하는 곡이 없으면 null을 반환한다", async t => {
  delete globalThis.__mediaAlbumCache;
  const { lookupVideoAlbum } = modules({})("lib/media-album.ts");
  const prevFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = prevFetch;
    delete globalThis.__mediaAlbumCache;
  });

  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      results: [
        {
          wrapperType: "track",
          kind: "song",
          artistName: "Various Artists",
          collectionName: "Best K-Pop Hits Compilation",
          trackName: "Lovesick",
          releaseDate: "2026-12-01T00:00:00Z",
          trackNumber: 12,
          trackCount: 30,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/kr/album/comp/1",
        },
        {
          wrapperType: "track",
          kind: "song",
          artistName: "ITZY",
          collectionName: "GOLD - EP",
          trackName: "Lovesick",
          releaseDate: "2026-11-10T00:00:00Z",
          trackNumber: 2,
          trackCount: 6,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/bb/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/kr/album/gold/2",
        },
      ],
    }),
  });

  const found = await lookupVideoAlbum({
    title: "Lovesick - 채령(ITZY) [뮤직뱅크/Music Bank] | KBS 261120 방송",
    artistName: "채령(ITZY)",
  });
  assert.deepEqual(found, {
    albumName: "GOLD - EP",
    artistName: "ITZY",
    trackName: "Lovesick",
    releaseDate: "2026-11-10",
    trackNumber: 2,
    trackCount: 6,
    coverUrl: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/bb/300x300bb.jpg",
    appleMusicUrl: "https://music.apple.com/kr/album/gold/2",
  });

  delete globalThis.__mediaAlbumCache;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      results: [
        {
          wrapperType: "track",
          kind: "song",
          artistName: "ILLIT",
          collectionName: "You're Under Arrest (Remixes)",
          trackName: "You're Under Arrest (Sped Up)",
          releaseDate: "2026-10-20T00:00:00Z",
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/rm/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/us/album/remixes/1",
        },
        {
          wrapperType: "track",
          kind: "song",
          artistName: "ILLIT",
          collectionName: "BREAK EVEN - EP",
          trackName: "You’re Under Arrest",
          releaseDate: "2026-10-15T00:00:00Z",
          trackNumber: 1,
          trackCount: 5,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/be/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/us/album/break-even/2",
        },
      ],
    }),
  });
  const translated = await lookupVideoAlbum({
    title: "[뮤뱅 원테이크 4K HDR] 아일릿 (ILLIT) '체포하겠어' 4K Bonus Ver. @뮤직뱅크 (Music Bank) 261030",
    artistName: "아일릿",
  });
  assert.equal(translated?.albumName, "BREAK EVEN - EP");
  assert.equal(translated?.trackName, "You’re Under Arrest");

  delete globalThis.__mediaAlbumCache;
  globalThis.fetch = async url => {
    const term = new URL(url).searchParams.get("term") ?? "";
    if (term.includes("기안84") || term.includes("I'm Gonna Toesa")) {
      return {
        ok: true,
        json: async () => ({
          results: [{
            wrapperType: "track",
            kind: "song",
            artistName: "SOYEON",
            collectionName: "What a Wonderful Life",
            trackName: "I’m gonna TOESA (feat. Kian84)",
            releaseDate: "2026-11-24T00:00:00Z",
            trackNumber: 1,
            trackCount: 2,
            artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/sy/100x100bb.jpg",
            collectionViewUrl: "https://music.apple.com/us/album/what-a-wonderful-life/1",
          }],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        results: [{
          wrapperType: "track",
          kind: "song",
          artistName: "Shin Giwon",
          collectionName: "Kpop Piano #91",
          trackName: "I'm Gonna Toesa",
          releaseDate: "2026-12-01T00:00:00Z",
        }],
      }),
    };
  };
  const soyeon = await lookupVideoAlbum({
    title: "소연 (SOYEON) '퇴사할게여 (Narr. 기안84)' Official Music Video",
    artistName: "소연",
  });
  assert.equal(soyeon?.albumName, "What a Wonderful Life");
  assert.equal(soyeon?.trackName, "I’m gonna TOESA (feat. Kian84)");

  delete globalThis.__mediaAlbumCache;
  delete globalThis.__mediaAlbumArtistCache;
  globalThis.fetch = async url => {
    const params = new URL(url).searchParams;
    if (params.get("entity") === "musicArtist") {
      return { ok: true, json: async () => ({ results: [{ artistName: "fromis_9" }] }) };
    }
    return {
      ok: true,
      json: async () => ({
        results: [{
          wrapperType: "track",
          kind: "song",
          artistName: "fromis_9",
          collectionName: "9 WAY TICKET - Single",
          trackName: "WE GO",
          releaseDate: "2021-05-17T00:00:00Z",
          trackNumber: 2,
          trackCount: 3,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/f9/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/us/album/9-way-ticket-single/1",
        }],
      }),
    };
  };
  const fromis = await lookupVideoAlbum({
    title: "프로미스나인 - WE GO [2026.10.03 2026 입크페스티벌 | 일산 킨텍스]",
    artistName: "프로미스나인",
  });
  assert.equal(fromis?.albumName, "9 WAY TICKET - Single");
  assert.equal(fromis?.artistName, "fromis_9");

  delete globalThis.__mediaAlbumCache;
  delete globalThis.__mediaAlbumArtistCache;
  globalThis.fetch = async url => {
    const term = new URL(url).searchParams.get("term") ?? "";
    assert.match(term, /Hearts2Hearts/);
    return {
      ok: true,
      json: async () => ({
        results: [{
          wrapperType: "track",
          kind: "song",
          artistName: "Hearts2Hearts",
          collectionName: "Lemon Tang - The 2nd Mini Album - EP",
          trackName: "Lemon Tang",
          releaseDate: "2026-06-01T00:00:00Z",
          trackNumber: 1,
          trackCount: 6,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/lt/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/us/album/lemon-tang/1",
        }],
      }),
    };
  };
  const h2h = await lookupVideoAlbum({
    title: "[페이스캠4K] 하츠투하츠 이안 'Lemon Tang' (Hearts2Hearts IAN FaceCam) @SBS Inkigayo 260628",
    artistName: "이안",
  });
  assert.equal(h2h?.albumName, "Lemon Tang - The 2nd Mini Album - EP");
  assert.equal(h2h?.artistName, "Hearts2Hearts");

  delete globalThis.__mediaAlbumCache;
  delete globalThis.__mediaAlbumArtistCache;
  globalThis.fetch = async url => {
    const term = new URL(url).searchParams.get("term") ?? "";
    assert.match(term, /LIGHTSUM/);
    return {
      ok: true,
      json: async () => ({
        results: [{
          wrapperType: "track",
          kind: "song",
          artistName: "LIGHTSUM",
          collectionName: "Light a Wish - Single",
          trackName: "VIVACE",
          releaseDate: "2021-10-13T00:00:00Z",
          trackNumber: 1,
          trackCount: 3,
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/ls/100x100bb.jpg",
          collectionViewUrl: "https://music.apple.com/us/album/light-a-wish-single/1",
        }],
      }),
    };
  };
  const lightsum = await lookupVideoAlbum({
    title: "260904 라잇썸 나영 LIGHTSUM NAYOUNG 🎧VIVACE+POSE! @열린음악회",
    artistName: "라잇썸 나영",
  });
  assert.equal(lightsum?.albumName, "Light a Wish - Single");
  assert.equal(lightsum?.artistName, "LIGHTSUM");

  delete globalThis.__mediaAlbumCache;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ results: [] }) });
  const missing = await lookupVideoAlbum({ title: "존재하지 않는 무대 12345", artistName: "미상" });
  assert.equal(missing, null);
});

test("GET /api/media/[id]/album은 접근 불가 미디어에 404를, 정상 미디어에 album과 private 캐시 헤더를 반환한다", async () => {
  let row = null;
  const load = modules({
    "@/lib/prisma": {
      prisma: {
        media: { findFirst: async () => row },
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "u1", role: "USER" }) },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-album": {
      lookupVideoAlbum: async () => ({
        albumName: "GOLD - EP",
        artistName: "ITZY",
        trackName: "Lovesick",
        releaseDate: "2026-11-10",
        trackNumber: 2,
        trackCount: 6,
        coverUrl: null,
        appleMusicUrl: null,
      }),
    },
  });
  const api = load("app/api/media/[id]/album/route.ts");

  const notFoundRes = await api.GET(new Request("http://local/api/media/hidden/album"), { params: Promise.resolve({ id: "hidden" }) });
  assert.equal(notFoundRes.status, 404);

  row = { id: "m1", title: "ITZY - Lovesick", memo: null, type: "VIDEO", person: { name: "ITZY" } };
  const okRes = await api.GET(new Request("http://local/api/media/m1/album"), { params: Promise.resolve({ id: "m1" }) });
  assert.equal(okRes.status, 200);
  assert.match(okRes.headers.get("Cache-Control") ?? "", /private/);
  const body = await okRes.json();
  assert.equal(body.album.albumName, "GOLD - EP");
});
