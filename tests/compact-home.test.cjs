const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");
const load = modules({
  "./HomeArchive.module.css": new Proxy({}, { get: (_, k) => k === "__esModule" ? false : k }),
  "./WatchShelf.module.css": {},
  "@/app/providers": { useSession: () => ({ id: "test" }) },
  "@/components/Toast": { useToast: () => () => {} },
  "@/components/FavoriteButton": () => React.createElement("button", {className:"btn fav-btn"}, "즐겨찾기"),
  "@/components/PreviewVideo": () => null,
  "@/lib/use-media-query": { useMediaQuery: () => false },
  "next/navigation": { useRouter: () => ({}) },
});
const render = (name, props) => renderToStaticMarkup(React.createElement(load("components/" + name).default, props));
const preferences = load("lib/home-preferences").DEFAULT_HOME_PREFERENCES;
const hero = render("HomeHero", {media: {id:"abc", title:"긴 제목을 가진 추천 영상과 무대 다시보기 2026", person:{id:"a",name:"아이돌"}, durationSec:180}});
const settings = render("HomePreferencesControl", {preferences, artists:[], onSave() {}});
const subtitles = render("SubtitleSearch", {compact:true, home:true});

test("home settings start closed and expose each saved section", () => {
  assert.match(settings, /aria-haspopup="dialog"/);
  assert.match(settings, /<dialog [^>]*aria-labelledby="home-settings-title"/);
  assert.doesNotMatch(settings, /<dialog [^>]*open/);
  assert.equal(settings.match(/위로 이동/g).length, preferences.order.length);
  assert.match(settings, /홈 화면 설정 닫기/);
  assert.equal(settings.match(/ 도움말"/g).length, preferences.order.length + 3);
  assert.match(settings, /class="settingsScroll".*id="home-count".*<\/fieldset><\/div><div class="settingsActions"/);
});

test("compact subtitle label keeps the full accessible name and stays home-only", () => {
  assert.match(subtitles, /aria-label="대사로 장면 찾기"/);
  assert.match(subtitles, /home-tool-short/);
  assert.doesNotMatch(render("SubtitleSearch", {compact:true}), /home-tool-short/);
});

test("compact recommendation retains playback, duration, scene and artist links", () => {
  assert.match(hero, /href="\/play\/abc"/);
  assert.match(hero, /href="\/persons\/a\?albums=1#artist-albums"/);
  assert.match(hero, /home-mobile-duration">3:00/);
  assert.match(hero, /장면 미리보기/);
});

test("the record sleeve keeps the stage and shows a compact date only for dated recordings", () => {
  const media = {
    id: "live", title: "Live", viewCount: 1, thumbnailPath: "photo.webp",
    memo: "곡명: Pink Venom\n무대명: 스페셜 스테이지", person: { id: "artist", name: "블랙핑크" },
  };
  const dated = render("HomeHero", { media: { ...media, recordedAt: new Date(2025, 1, 6) } });
  assert.match(dated, /data-record="true"/);
  assert.match(dated, /home-hero-caption-stage[^>]*>스페셜 스테이지/);
  assert.match(dated, /home-desktop-date">촬영 2025년 2월 6일/);
  assert.match(dated, /home-mobile-date">2025\. 02\. 06/);
  assert.ok(dated.indexOf("home-hero-heading") < dated.indexOf("hero-artist-albums"));
  for (const recordedAt of [null, "not-a-date"]) {
    const undated = render("HomeHero", { media: { ...media, recordedAt } });
    assert.doesNotMatch(undated, /home-hero-caption-date|home-mobile-date/);
    assert.match(undated, /home-hero-caption-stage/);
  }
});

test("home artwork reserves bounded space for portrait, landscape and ultrawide media", () => {
  const renderSize = (width, height) => render("HomeHero", {
    media: { id: "size", title: "Live", viewCount: 0, width, height },
  });
  for (const [width, height, ratio] of [[9, 16, 4 / 3], [16, 9, 16 / 9], [32, 9, 2]]) {
    assert.ok(renderSize(width, height).includes(`aspect-ratio:${ratio}`));
  }
  assert.doesNotMatch(renderSize(1920, 0), /aspect-ratio:/);
  assert.doesNotMatch(renderSize(null, null), /aspect-ratio:/);
});

test("continue cards keep removal separate from the play link when metadata is missing", () => {
  const cards = render("ContinueWatching", { items: [
    { id: "a", title: "기록 영상", position: 23 },
    { id: "b", title: "긴 공연", position: 3663, durationSec: 7330, progress: 0.5 },
  ] });
  assert.match(cards, /href="\/play\/a"/);
  assert.match(cards, /1:01:03부터/);
  assert.match(cards, /1:01:07 남음/);
  assert.equal(cards.match(/<\/a><button[^>]*continue-remove/g)?.length, 2);
  assert.match(cards, /aria-label="기록 영상 이어보기 목록에서 지우기"/);
});

test("나의 시청은 첫 탭의 카드만 렌더링하고 세 탭을 제공한다", () => {
  const items = {
    continue: [{ id: "continue", title: "보던 영상", position: 30 }],
    recent: [{ id: "recent", title: "최근 영상", watchDate: "2026-12-15", watchLater: false }],
    later: [{ id: "later", title: "저장 영상", watchLater: true }],
  };
  const shelf = render("WatchShelf", { items, autoRemove: false });
  assert.match(shelf, />나의 시청<\/h2>/);
  assert.match(shelf, /aria-pressed="true"[^>]*>이어보기/);
  assert.match(shelf, /aria-pressed="false"[^>]*>최근 본/);
  assert.match(shelf, /aria-pressed="false"[^>]*>나중에 볼/);
  assert.doesNotMatch(shelf, /최근 영상|저장 영상/);
  assert.equal(shelf.match(/class="[^"]*continue-remove/g)?.length, 1);

  const recent = render("WatchShelf", { items: { ...items, continue: [] }, autoRemove: false });
  assert.match(recent, /aria-pressed="true"[^>]*>최근 본/);
  assert.match(recent, /<time[^>]*dateTime="2026-12-15">2026-12-15<\/time>/i);
  assert.doesNotMatch(recent, /저장 영상/);

  const later = render("WatchShelf", { items: { ...items, continue: [], recent: [] }, autoRemove: false });
  assert.match(later, /aria-pressed="true"[^>]*>나중에 볼/);
  assert.match(later, /aria-label="나중에 볼 목록에서 빼기"/);
});

test("모바일 크기 작게 보기는 보관함 3열 격자와 홈 작은 카드 폭을 적용한다", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "..");

  const globals = fs.readFileSync(path.join(root, "app", "globals.css"), "utf8");
  const homeModule = fs.readFileSync(path.join(root, "components", "HomeArchive.module.css"), "utf8");
  const compactHome = fs.readFileSync(path.join(root, "app", "compact-home.css"), "utf8");

  assert.match(globals, /\.media-grid\.is-small\s*\{\s*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(180px,\s*100%\),\s*1fr\)\)/);
  assert.match(globals, /@media \(max-width: 640px\)\s*\{\s*\.media-grid\.is-small\s*\{\s*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(globals, /@media \(max-width: 380px\)\s*\{\s*\.media-grid\.is-small\s*\{\s*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);

  const railSmallMatch = homeModule.match(/\.section\[data-rail-size="small"\]\s*:global\(\.media-row-list\),\s*\.section\[data-rail-size="small"\]\s*:global\(\.continue-list\)\s*\{[^}]*clamp\(([^,]+)rem,/);
  assert.ok(railSmallMatch, "small rail-size rule should cover both media-row-list and continue-list with clamp(...)");
  assert.ok(Number(railSmallMatch[1]) < 10, `expected small rail min width < 10rem, got ${railSmallMatch[1]}`);

  assert.match(compactHome, /\[data-rail-size="small"\]\s*\{\s*--rail-columns:\s*calc\(var\(--home-columns\) \+ 1\)/);
  assert.match(compactHome, /\[data-rail-size="large"\]\s*\{\s*--rail-columns:\s*max\(1,\s*var\(--home-columns\) - 1\)/);
  assert.match(compactHome, /\[data-rail-size\]\s*:is\(\.continue-list,\s*\.media-row-list:has\(\[data-compact-card\]\)\)\s*\{[^}]*grid-auto-columns:\s*calc\(\(100% - \(var\(--rail-columns\) - 1\) \* var\(--shelf-gap\)\) \/ var\(--rail-columns\)\)/);
});
