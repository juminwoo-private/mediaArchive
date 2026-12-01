const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");
const { loadDiscography, videoSongKeys, chapterSongKeys, trackMatches } = modules()("lib/artist-discography.ts");

test("곡명과 한영 병기 뮤직비디오를 연결하고 별도 버전과 부분 일치를 제외한다", () => {
  const mv = videoSongKeys("ILLIT (아일릿) '체포하겠어 (You’re Under Arrest)’ Official MV");
  assert.ok(trackMatches("You’re Under Arrest", mv));
  assert.ok(trackMatches("More", videoSongKeys("공연 영상", "곡명: More")));
  assert.ok(!trackMatches("More", videoSongKeys("More (Remix)")));
  assert.ok(!trackMatches("More", videoSongKeys("More and More")));
});

test("유튜브 무대/직캠 제목과 로마자 표기 애플뮤직 트랙을 한글·영문 모두 매칭하고 리믹스는 구분한다", () => {
  const mnet = videoSongKeys("아일릿 (ILLIT) - 빌려온 고양이 (Do the Dance) #엠카운트다운 EP.895 | Mnet 250703 방송", null, ["아일릿", "ILLIT"]);
  const picnic = videoSongKeys("아일릿(ILLIT) - 빌려온 고양이 (Do The Dance) 직캠 | Friend's Night PICNIC · 250617", null, ["아일릿", "ILLIT"]);

  assert.ok(trackMatches("Billyeoon Goyangi (Do the Dance)", mnet));
  assert.ok(trackMatches("Billyeoon Goyangi (Do the Dance)", picnic));

  // 리믹스·인스트루멘탈 트랙에는 원곡 무대 영상이 오매칭되지 않아야 한다
  for (const variantTrack of [
    "Billyeoon Goyangi (Do the Dance) [Snail's House Remix]",
    "Billyeoon Goyangi (Do the Dance) [Sunlight Remix]",
    "Billyeoon Goyangi (Do the Dance) [Remix]",
    "Billyeoon Goyangi (Do the Dance) [Breakbot & Irfane Remix]",
    "Billyeoon Goyangi (Do the Dance) [Slowed + Reverb]",
    "Billyeoon Goyangi (Do the Dance) [Instrumental]",
  ]) {
    assert.ok(!trackMatches(variantTrack, mnet), `${variantTrack} must not match original Mnet stage`);
    assert.ok(!trackMatches(variantTrack, picnic), `${variantTrack} must not match original Picnic fancam`);
  }

  // 리믹스 영상은 해당 리믹스 트랙에만 연결되어야 한다
  const remixVideo = videoSongKeys("아일릿 (ILLIT) - 빌려온 고양이 (Do the Dance) [Snail's House Remix]", null, ["아일릿", "ILLIT"]);
  assert.ok(trackMatches("Billyeoon Goyangi (Do the Dance) [Snail's House Remix]", remixVideo));
  assert.ok(!trackMatches("Billyeoon Goyangi (Do the Dance)", remixVideo));
});

test("부제 없는 순수 한글 제목도 로마자 트랙명과 자동 매칭하고 구두점 차이를 허용한다", () => {
  const dashStage = videoSongKeys("아일릿 - 빌려온 고양이 직캠 250703", null, ["아일릿", "ILLIT"]);
  const noDashFancam = videoSongKeys("250703 아일릿 빌려온 고양이 직캠", null, ["아일릿", "ILLIT"]);
  const chepoStage = videoSongKeys("아일릿 - 체포하겠어 무대", null, ["아일릿", "ILLIT"]);
  const iuLive = videoSongKeys("아이유 - 좋은 날 라이브", null, ["아이유", "IU"]);
  const tickTack = videoSongKeys("아일릿 - Tick Tack 직캠", null, ["아일릿", "ILLIT"]);

  assert.ok(trackMatches("Billyeoon Goyangi", dashStage));
  assert.ok(trackMatches("Billyeoon Goyangi", noDashFancam));
  assert.ok(trackMatches("Chepohagesseo", chepoStage));
  assert.ok(trackMatches("Joeun Nal", iuLive));
  assert.ok(trackMatches("Tick-Tack", tickTack));
});

test("여러 곡 영상의 챕터 번호를 떼어 내고 앨범 수록곡과 정확히 연결한다", () => {
  const ch1 = chapterSongKeys("01. 빌려온 고양이 (Do the Dance)", ["아일릿", "ILLIT"]);
  const ch2 = chapterSongKeys("02. Magnetic", ["아일릿", "ILLIT"]);
  const ch3 = chapterSongKeys("3) 아일릿 - 체포하겠어 (Encore)", ["아일릿", "ILLIT"]);

  assert.ok(trackMatches("Billyeoon Goyangi (Do the Dance)", ch1));
  assert.ok(!trackMatches("Billyeoon Goyangi (Do the Dance) [Snail's House Remix]", ch1));
  assert.ok(trackMatches("Magnetic", ch2));
  assert.ok(trackMatches("Chepohagesseo", ch3));
});

test("동명이인 선택 후 해당 앨범의 빠진 곡만 보완하고 디스크·트랙 순서로 표시한다", async t => {
  const song = (id, track, name, collectionId = 100) => ({
    kind: "song", collectionId, trackId: id, trackNumber: track, trackName: name,
  });
  t.mock.method(global, "fetch", async url => {
    const p = new URL(url).searchParams;
    let results;
    if (p.get("entity") === "musicArtist") results = [1, 2].map(artistId => ({ artistId, artistName: "가수" }));
    else if (p.get("entity") === "album") {
      assert.equal(p.get("id"), "2");
      results = [{ wrapperType: "collection", collectionId: 100, collectionName: "음반", trackCount: 3 }];
    } else {
      assert.equal(p.get("id"), "100");
      results = p.get("country") === "KR" ? [song(20, 2, "두 번째")] : [
        song(22, 2, "Second"), song(10, 1, "First"), { ...song(30, 1, "Encore"), discNumber: 2 }, song(90, 9, "다른 앨범", 999),
      ];
    }
    return Response.json({ results });
  });
  assert.equal((await loadDiscography("가수")).view, "artists");
  assert.equal((await loadDiscography("가수", "2", "999")).view, "albums");
  const { tracks } = await loadDiscography("가수", "2", "100");
  assert.deepEqual(tracks.map(t => t.name), ["First", "두 번째", "Encore"]);
});
