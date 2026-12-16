const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

const runtime = require("react/jsx-runtime");
const hovered = [];
function recordHover(render) {
  return (type, props, key) => {
    if (props.onPointerEnter && props.onPointerLeave) hovered.push(props.className);
    return render(type, props, key);
  };
}
const load = modules({
  "./WatchShelf.module.css": {},
  "react/jsx-runtime": { ...runtime, jsx: recordHover(runtime.jsx), jsxs: recordHover(runtime.jsxs) },
  "next/link": ({ children, ...props }) => createElement("a", props, children),
  "next/navigation": { useRouter: () => ({ refresh() {} }) },
  "@/app/providers": { useSession: () => ({ id: "owner" }) },
  "@/components/Toast": { useToast: () => () => {} },
  "./PlaylistAlbumCover.module.css": {},
  "./MediaCard.module.css": { feed: "feed-card", dateStamp: "date-stamp", views: "views" },
});
const MediaRow = load("components/MediaRow.tsx").default;
const MediaCard = load("components/MediaCard.tsx").default;
const media = {
  id: "stage",
  userId: "owner",
  title: "무대 제목",
  createdAt: new Date(2026, 8, 1),
  recordedAt: new Date(2026, 7, 9),
  viewCount: 25,
  durationSec: 222,
  width: 720,
  height: 1280,
  watchState: "watched",
  _count: { comments: 4 },
  tags: ["가수", "MV", "직캠", "그룹명"].map((name, index) => ({ tagId: `${index}`, tag: { name } })),
};

test("홈의 새 영상과 최근 본 영상에는 제목, 인물, 길이와 상세 정보 버튼만 남는다", () => {
  for (const kind of ["latest", "recent"]) {
    const item = { ...media, isNas: true, person: { id: "artist", name: "아이브" } };
    const html = renderToStaticMarkup(createElement(MediaRow, { compact: true, kind, title: "영상", items: [item] }));
    assert.match(html, /data-compact-card="true"/);
    assert.match(html, /href="\/play\/stage"/);
    assert.match(html, /media-card-duration">3:42/);
    assert.match(html, /media-card-title"[^>]*>무대 제목/);
    assert.match(html, /href="\/persons\/artist"/);
    assert.match(html, /aria-label="무대 제목 상세 정보"/);
    assert.doesNotMatch(html, /media-card-(?:facts|meta|footer|edit|fav|watched|orient)|date-stamp|조회수|댓글|#MV|NAS/);
  }
});

test("홈 카드의 상세 버튼은 재생 불가와 시크릿 상태를 알린다", () => {
  const html = renderToStaticMarkup(createElement(MediaCard, {
    variant: "home", media: { ...media, isHidden: true, fileAvailability: "offline" },
  }));
  assert.match(html, /aria-label="무대 제목 저장소 오프라인 · 시크릿 영상 상세 정보"/);
});

test("탐색 가로 줄은 촬영일과 관리 기능을 본문에 배치하고 영상 유형 태그 하나를 표시한다", () => {
  hovered.length = 0;
  const html = renderToStaticMarkup(createElement(MediaRow, { kind: "latest", title: "최근 추가", items: [media] }));
  assert.equal(hovered.length, 1);
  assert.match(hovered[0], /^media-card-thumb\b/);
  const [thumbnail, body] = html.split('class="media-card-body"');
  assert.match(thumbnail, /media-card-duration">3:42/);
  assert.match(thumbnail, /media-card-fav/);
  assert.match(thumbnail, /media-card-orient">세로/);
  assert.doesNotMatch(thumbnail, /26\.08\.09|조회수|media-card-watched|media-card-edit/);
  assert.match(body, /date-stamp[^>]+촬영일[^>]*>.*26\.08\.09/);
  assert.match(body, /조회수<\/span>25/);
  assert.match(body, /댓글<\/span>4/);
  assert.match(body, /media-card-watch-state[^>]+data-state="watched"/);
  assert.match(body, /media-card-watched.*media-card-edit.*숨기기/);
  assert.match(body, />#MV</);
  assert.doesNotMatch(body, /#가수|#직캠|#그룹명|sticker-more/);
});

test("탐색 카드의 숨기기와 해제는 설명이 있는 아이콘만 표시하고 재생 메뉴는 글자를 유지한다", () => {
  const VisibilityButton = load("components/MediaVisibilityButton.tsx").default;
  for (const isHidden of [false, true]) {
    const label = isHidden ? "숨기기 해제" : "숨기기";
    const html = renderToStaticMarkup(createElement(MediaCard, { media: { ...media, isHidden }, variant: "feed" }));
    const button = html.match(/<button[^>]*media-visibility-button[^>]*>.*?<\/button>/)?.[0];
    assert.ok(button?.includes('aria-label="' + label + '"'));
    assert.match(button, /title="[^"]+"/);
    assert.match(button, /<svg/);
    assert.equal(button.replace(/<[^>]+>/g, "").trim(), "");
    const menu = renderToStaticMarkup(createElement(VisibilityButton, { mediaId: media.id, isHidden, leavePage: true }));
    assert.ok(menu.includes(label + "</button>"));
  }
});

test("탐색 카드는 촬영일이 없으면 추가일을 표시하고 일반 태그는 영상 유형으로 쓰지 않는다", () => {
  const item = { ...media, recordedAt: null, tags: [media.tags[0]] };
  const html = renderToStaticMarkup(createElement(MediaCard, { media: item, variant: "feed" }));
  assert.match(html, /date-stamp[^>]+추가일[^>]*>.*26\.09\.01/);
  assert.doesNotMatch(html, /sticker-tags/);
});

test("기본 카드와 관련 영상 가로 줄은 보관함의 상세 정보를 표시한다", () => {
  const card = createElement(MediaCard, { media });
  const relatedRow = createElement(MediaRow, { kind: "related", title: "관련 영상", items: [media] });
  for (const element of [card, relatedRow]) {
    const html = renderToStaticMarkup(element);
    const [thumbnail, body] = html.split('class="media-card-body"');
    assert.match(thumbnail, /media-card-duration">3:42/);
    assert.doesNotMatch(thumbnail, /26\.08\.09|조회수/);
    assert.match(thumbnail, /media-card-watched.*media-card-edit/);
    assert.match(body, /date-stamp[^>]+촬영일[^>]*>.*26\.08\.09/);
    assert.match(body, /media-card-facts.*조회수<\/span>25/);
    assert.match(body, /#가수.*#MV.*#직캠.*sticker-more[^>]*>\+1/);
  }
});

test("로컬 영상은 원본에서 표지를 요청하고 선택 모드에서는 상세 버튼을 숨긴다", () => {
  const html = renderToStaticMarkup(createElement(MediaCard, { media }));
  assert.match(html, /quality-cover\?id=stage/);
  assert.match(html, /aria-haspopup="dialog"/);
  const selected = renderToStaticMarkup(createElement(MediaCard, { media, selectMode: true }));
  assert.doesNotMatch(selected, /aria-haspopup="dialog"/);
});

test("4K와 세로 영상 배지를 표시하고 저장소 문제가 있으면 우선 표시한다", () => {
  const stage = { ...media, watchState: "unwatched", width: 2160, height: 3840 };
  assert.match(renderToStaticMarkup(createElement(MediaCard, { media: stage })), />4K</);
  const unavailable = renderToStaticMarkup(createElement(MediaCard, { media: { ...stage, fileAvailability: "offline" }, isNew: true }));
  assert.match(unavailable, /저장소 오프라인/);
  assert.doesNotMatch(unavailable, />4K</);
});

test("썸네일이 없는 외부 영상 카드도 영상 길이, 재생 링크, 안내를 표시한다", () => {
  const html = renderToStaticMarkup(createElement(MediaCard, { media: { ...media, isExternal: true } }));
  assert.match(html, /media-card-thumb-fallback.*썸네일 없음/);
  assert.match(html, /media-card-duration">3:42/);
  assert.match(html, /href="\/play\/stage"/);
});

test("보관함과 홈 카드에 저장 위치와 검증된 백업 상태를 같은 배지로 표시한다", () => {
  const render = (status, props = {}) => renderToStaticMarkup(createElement(MediaCard, { media: { ...media, ...status }, ...props }));
  for (const variant of ["library", "feed"]) {
    const backedUp = render({ isNas: true, backupComplete: true }, { variant });
    assert.match(backedUp, /media-card-facts.*data-storage="nas"[^>]*>.*NAS/);
    assert.match(backedUp, /data-storage="backup"[^>]*>.*백업 완료/);
    const missing = render({ isNas: true, fileAvailability: "missing", backupComplete: true }, { variant, selectMode: true });
    assert.match(missing, /data-storage="missing"[^>]*>.*파일 없음/);
    assert.doesNotMatch(missing, /data-storage="(?:nas|backup)"/);
    assert.match(render({ isExternal: true }, { variant }), /data-storage="link"[^>]*>.*링크/);
  }
});
