const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");
const { loadDiscography, videoSongKeys, trackMatches } = modules()("lib/artist-discography.ts");

test("곡명과 한영 병기 뮤직비디오를 연결하고 별도 버전과 부분 일치를 제외한다", () => {
  const mv = videoSongKeys("ILLIT (아일릿) '체포하겠어 (You’re Under Arrest)’ Official MV");
  assert.ok(trackMatches("You’re Under Arrest", mv));
  assert.ok(trackMatches("More", videoSongKeys("공연 영상", "곡명: More")));
  assert.ok(!trackMatches("More", videoSongKeys("More (Remix)")));
  assert.ok(!trackMatches("More", videoSongKeys("More and More")));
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
