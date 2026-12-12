const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");
const load = modules({
  "./HomeArchive.module.css": new Proxy({}, { get: (_, k) => k === "__esModule" ? false : k }),
  "@/components/Toast": { useToast: () => () => {} },
  "@/components/FavoriteButton": () => React.createElement("button", {className:"btn fav-btn"}, "즐겨찾기"),
  "@/components/PreviewVideo": () => null,
  "@/lib/use-media-query": { useMediaQuery: () => false },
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
