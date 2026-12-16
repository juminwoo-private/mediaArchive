/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner uses CommonJS. */
// 홈 목록 검색·필터(시청 상태·해상도·검색 문법), 비슷한 영상 고르기, 여러 링크 입력 읽기
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");

function load(filename) {
  const file = path.join(root, filename);
  const mod = new Module(file, module);
  mod.paths = module.paths;
  mod._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  return mod.exports;
}
const { modules } = require("./helpers.cjs");
const { EMPTY_FILTER, filterAndSortMedia, findMatchedMarker, parseLibraryFilter, parseSearchQuery, toLibraryQuery } = modules()("lib/media-filter.ts");
const { pickSimilarMedia } = load("lib/similar-media.ts");
const { parseUrlList } = load("lib/media-form.ts");

const media = (id, extra = {}) => ({ id, title: id, createdAt: "2026-01-01", viewCount: 0, tags: [], person: null, memo: "", ...extra });
const tags = (...names) => names.map(name => ({ tag: { name } }));
const ids = list => list.map(m => m.id);

test("검색어 문법: 띄어쓰기는 모두 포함, |는 둘 중 하나, -는 빼기, 따옴표는 구절 그대로", () => {
  assert.deepEqual(parseSearchQuery("아이유 라이브"), [{ any: ["아이유"], exclude: false }, { any: ["라이브"], exclude: false }]);
  assert.deepEqual(parseSearchQuery("A|b -직캠 \"Hello  World\""), [
    { any: ["a", "b"], exclude: false }, { any: ["직캠"], exclude: true }, { any: ["hello  world"], exclude: false },
  ]);
  assert.deepEqual(parseSearchQuery("-\"쇼 음악\" \"닫지 않은 따옴표"), [{ any: ["쇼 음악"], exclude: true }, { any: ["닫지 않은 따옴표"], exclude: false }]);
  assert.deepEqual(parseSearchQuery("  | \"\"  "), []);
});

test("검색은 제목·인물·태그·메모 어디든 맞으면 되고, 모든 단어가 맞아야 한다", () => {
  const list = [
    media("라이브 무대", { person: { name: "아이유" } }),
    media("인터뷰", { person: { name: "아이유" }, tags: tags("라이브") }),
    media("직캠 라이브", { person: { name: "아이유" } }),
    media("뮤비", { memo: "라이브 버전 아님" }),
  ];
  const search = q => ids(filterAndSortMedia(list, { ...EMPTY_FILTER, q }));
  assert.deepEqual(search("아이유 라이브").sort(), ["라이브 무대", "인터뷰", "직캠 라이브"].sort());
  assert.deepEqual(search("아이유 라이브 -직캠").sort(), ["라이브 무대", "인터뷰"].sort());
  assert.deepEqual(search("인터뷰|뮤비").sort(), ["뮤비", "인터뷰"].sort());
  assert.deepEqual(search("\"버전 아님\""), ["뮤비"]);
  assert.deepEqual(search("라이브 버전"), ["뮤비"]);
});

test("초성·별칭·곡명과 자연어 필터를 같은 검색어에서 조합한다", () => {
  const { compileMediaSearch } = modules()("lib/korean-search.ts");
  const now = Date.parse("2026-12-15T08:00:00Z");
  const previous = compileMediaSearch("지난 주", { now }).created;
  assert.equal(previous.from.toISOString(), "2026-12-08T08:00:00.000Z");
  assert.equal(previous.until.toISOString(), "2026-12-15T08:00:00.000Z");
  assert.deepEqual(compileMediaSearch("최근 일주일", { now }).created, previous);

  const list = [
    media("stage", { title: "WE GO 무대", person: { name: "fromis_9" } }),
    media("magnetic", { title: "Magnetic", person: { name: "ILLIT" }, height: 2160 }),
    media("tag", { tags: tags("프로미스나인"), memo: "직캠" }),
    media("itzy", { person: { name: "ITZY" }, watchState: "unwatched" }),
    media("itzy-watched", { person: { name: "있지" }, watchState: "watched" }),
    media("live", { title: "Live" }),
  ];
  const search = q => ids(filterAndSortMedia(list, { ...EMPTY_FILTER, q }));
  assert.deepEqual(search("ㅇㅇㄹ 4K"), ["magnetic"]);
  assert.deepEqual(search("ㅍㄹㅁㅅㄴㅇ -직캠 위고"), ["stage"]);
  assert.deepEqual(search('"위고"'), []);
  assert.deepEqual(search('"WE GO"|마그네틱'), ["stage", "magnetic"]);
  assert.deepEqual(search("안 본 잇지"), ["itzy"]);
  assert.deepEqual(search("아이브"), []);
  const markers = [{ label: "후렴 WE GO", startSec: 42 }];
  assert.equal(findMatchedMarker(markers, "위고 4K"), markers[0]);
});

test("구간·챕터 이름도 검색되고, 맞은 장면 중 가장 앞선 것을 고른다 (빼기 단어는 장면 고르기에 쓰지 않음)", () => {
  const markers = [{ label: "인트로", startSec: 0 }, { label: "2절 후렴", startSec: 95 }, { label: "마지막 후렴", startSec: 180 }];
  const list = [media("공연", { markers }), media("인터뷰")];
  assert.deepEqual(ids(filterAndSortMedia(list, { ...EMPTY_FILTER, q: "후렴" })), ["공연"]);
  assert.deepEqual(ids(filterAndSortMedia(list, { ...EMPTY_FILTER, q: "-인트로" })), ["인터뷰"]);
  assert.deepEqual(findMatchedMarker(markers, parseSearchQuery("후렴")), markers[1]);
  assert.deepEqual(findMatchedMarker(markers, parseSearchQuery("공연 인트로|마지막")), markers[0]);
  assert.equal(findMatchedMarker(markers, parseSearchQuery("-인트로")), undefined);
  assert.equal(findMatchedMarker(markers, parseSearchQuery("")), undefined);
  assert.equal(findMatchedMarker(undefined, parseSearchQuery("후렴")), undefined);
});

test("시청 상태로 거르고, 주소에 남겼다가 다시 읽는다", () => {
  const list = [media("a", { watchState: "unwatched" }), media("b", { watchState: "watching" }), media("c", { watchState: "watched" })];
  assert.deepEqual(ids(filterAndSortMedia(list, { ...EMPTY_FILTER, watched: "watched" })), ["c"]);
  assert.equal(filterAndSortMedia(list, EMPTY_FILTER).length, 3);

  const filter = { ...EMPTY_FILTER, q: "아이유 -직캠", watched: "unwatched", fav: true };
  const query = toLibraryQuery(filter);
  assert.deepEqual(parseLibraryFilter(Object.fromEntries(new URLSearchParams(query))), filter);
  assert.equal(parseLibraryFilter({ watched: "모름" }).watched, "");
});

test("해상도 구간으로 거르고(높이 모르는 영상 제외), 해상도·용량 순으로 정렬한다", () => {
  const list = [media("720", { height: 720, fileSize: 30 }), media("1080", { height: 1080, fileSize: 10 }), media("2160", { height: 2160, fileSize: 20 }), media("unknown", { height: null })];
  const run = extra => ids(filterAndSortMedia(list, { ...EMPTY_FILTER, ...extra }));
  assert.deepEqual(run({ res: "sd" }), ["720"]);
  assert.deepEqual(run({ res: "fhd" }), ["1080"]);
  assert.deepEqual(run({ res: "uhd" }), ["2160"]);
  assert.deepEqual(run({ sort: "height_desc" }), ["2160", "1080", "720", "unknown"]);
  assert.deepEqual(run({ sort: "fileSize_asc" }).slice(1), ["1080", "2160", "720"]);

  const filter = { ...EMPTY_FILTER, res: "qhd", sort: "height_asc" };
  assert.deepEqual(parseLibraryFilter(Object.fromEntries(new URLSearchParams(toLibraryQuery(filter)))), filter);
  assert.equal(parseLibraryFilter({ res: "8k" }).res, "");
});

test("비슷한 영상: 같은 인물 3점 + 겹치는 태그 1점, 지금 영상·다 본 영상·관련 없는 영상은 뺀다", () => {
  const current = media("now", { person: { name: "아이유" }, tags: tags("라이브", "무대") });
  const list = [
    current,
    media("tag2", { tags: tags("라이브", "무대"), createdAt: "2026-01-02" }),
    media("person", { person: { name: "아이유" }, createdAt: "2026-01-01" }),
    media("person-new", { person: { name: "아이유" }, createdAt: "2026-02-01" }),
    media("person+tag", { person: { name: "아이유" }, tags: tags("무대") }),
    media("watched", { person: { name: "아이유" }, tags: tags("라이브"), watchState: "watched" }),
    media("none", { person: { name: "다른 사람" }, tags: tags("인터뷰") }),
  ];
  assert.deepEqual(ids(pickSimilarMedia(current, list)), ["person+tag", "person-new", "person", "tag2"]);
  assert.deepEqual(ids(pickSimilarMedia(current, list, 2)), ["person+tag", "person-new"]);
});

test("여러 링크 입력: 빈 줄·중복은 한 번만, 링크가 아닌 줄은 따로 센다", () => {
  assert.deepEqual(
    parseUrlList(" https://youtu.be/a \r\n\nhttps://youtu.be/a\nhttp://example.com/b\n그냥 글자\nftp://x\n"),
    { urls: ["https://youtu.be/a", "http://example.com/b"], invalid: 2 },
  );
  assert.deepEqual(parseUrlList(""), { urls: [], invalid: 0 });
});

test("저장 방식(소장 파일/링크 전용) 필터로 거르고 쿼리로 왕복한다", () => {
  const list = [
    media("loc", { isExternal: false, filePath: "/media/loc.mp4" }),
    media("lnk", { isExternal: true, filePath: "" }),
  ];
  assert.deepEqual(ids(filterAndSortMedia(list, { ...EMPTY_FILTER, source: "local" })), ["loc"]);
  assert.deepEqual(ids(filterAndSortMedia(list, { ...EMPTY_FILTER, source: "link" })), ["lnk"]);

  const filter = { ...EMPTY_FILTER, source: "link" };
  assert.deepEqual(parseLibraryFilter(Object.fromEntries(new URLSearchParams(toLibraryQuery(filter)))), filter);
  assert.equal(parseLibraryFilter({ source: "cloud" }).source, "");
});
