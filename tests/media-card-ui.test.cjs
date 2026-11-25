const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

const load = modules({
  "next/link": ({ children, ...props }) => createElement("a", props, children),
  "next/navigation": { useRouter: () => ({ refresh() {} }) },
  "@/app/providers": { useSession: () => ({ id: "owner" }) },
  "@/components/Toast": { useToast: () => () => {} },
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

test("홈 가로 줄은 촬영일과 관리 기능을 본문에 배치하고 영상 유형 태그 하나를 표시한다", () => {
  const html = renderToStaticMarkup(createElement(MediaRow, { kind: "latest", title: "최근 추가", items: [media] }));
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

test("홈 카드는 촬영일이 없으면 추가일을 표시하고 일반 태그는 영상 유형으로 쓰지 않는다", () => {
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

test("썸네일이 없는 카드도 영상 길이, 재생 링크, 안내를 표시한다", () => {
  const html = renderToStaticMarkup(createElement(MediaCard, { media }));
  assert.match(html, /media-card-thumb-fallback.*썸네일 없음/);
  assert.match(html, /media-card-duration">3:42/);
  assert.match(html, /href="\/play\/stage"/);
});
