const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

const noop = () => null;
const Player = modules({
  "./ExternalMediaPlayer.module.css": new Proxy({}, { get: (_target, key) => key === "__esModule" ? false : key }),
  "next/navigation": { useRouter: () => ({}) },
  "@/components/PlaybackTabs": ({ hasScenes, hasLyrics }) =>
    React.createElement("nav", { "data-scenes": hasScenes, "data-lyrics": hasLyrics }),
  "@/components/ReactionBar": { ReactionBar: noop, ReactionOverlay: noop, useMediaReactions: () => ({ floating: [], buckets: [] }) },
  ...Object.fromEntries(["SceneBar", "ChapterList", "SegmentMarkers", "LyricsPanel", "ShareSceneButton", "UpgradeToLocalButton"].map(name => [`@/components/${name}`, noop])),
})("components/ExternalMediaPlayer.tsx").default;

const youtube = {
  mediaId: "fixture",
  title: "YouTube fixture",
  playback: { kind: "youtube", videoId: "fixture", sourceUrl: "https://youtu.be/fixture" },
};

function render(props) {
  return renderToStaticMarkup(React.createElement(Player, props));
}

test("외부 플레이어는 재생 설정과 장면 패널을 분리하고 작은 창에서 숨긴다", () => {
  const full = render({ ...youtube, poster: "/poster.jpg", lyrics: "가사" });
  assert.equal((full.match(/aria-label="YouTube fixture YouTube 플레이어"/g) ?? []).length, 1);
  assert.match(full, /aria-label="재생 설정" aria-expanded="false" aria-controls="([^"]+)".*?<div id="\1" class="statusActions" data-open="false"/);
  assert.match(full, /<nav data-scenes="true" data-lyrics="true"><\/nav><div class="scenePanels" data-play-panel="scenes">/);

  const mini = render({ ...youtube, mini: true });
  assert.match(mini, /class="mini-player-controls"/);
  assert.match(mini, /aria-label="YouTube fixture YouTube 플레이어"/);
  assert.doesNotMatch(mini, /data-play-panel|aria-label="재생 설정"/);
});

test("외부 사이트 영상은 원본 링크를 제공하고 빈 장면 탭이나 재생 설정을 활성화하지 않는다", () => {
  const sourceUrl = "https://vimeo.com/fixture";
  const markup = render({ ...youtube, playback: { kind: "external-page", hostname: "vimeo.com", sourceUrl } });
  assert.ok(markup.includes(`<a class="btn btn-primary mobileOnly" href="${sourceUrl}"`));
  assert.match(markup, /aria-label="재생 순서 설정 불가" disabled/);
  assert.match(markup, /aria-label="재생 설정" aria-expanded="false" aria-controls="[^"]+" disabled/);
  assert.match(markup, /<nav data-scenes="false"/);
  assert.doesNotMatch(markup, /iframeHost/);
  assert.doesNotMatch(markup, /화면 속 화면/);
});

test("documentPictureInPicture가 없는 HTTP IP 환경에서도 유튜브 화면 속 화면 버튼을 표시한다", () => {
  const markup = render({ ...youtube });
  assert.match(markup, />화면 속 화면<\/button>/);
});

test("목록 마지막 영상에서도 loopFirst가 있으면 순차 재생과 다음(처음 영상) 버튼이 활성화되고, 1개 목록이면 비활성화된다", () => {
  const withLoop = render({
    ...youtube,
    next: null,
    loopFirst: { href: "/play/first-1", title: "첫 번째 곡" },
  });
  assert.match(withLoop, /<option[^>]*value="sequential"[^>]*>순차 재생<\/option>/);
  assert.doesNotMatch(withLoop, /<option[^>]*value="sequential"[^>]*disabled/);
  assert.match(withLoop, /title="처음 영상으로: 첫 번째 곡 \(Shift\+N\)"/);
  assert.doesNotMatch(withLoop, /다음 영상 없음/);

  const singleVideo = render({ ...youtube, next: null, loopFirst: null });
  assert.match(singleVideo, /<option[^>]*value="sequential"[^>]*disabled[^>]*>순차 재생 \(다음 영상 없음\)<\/option>/);
  assert.match(singleVideo, /title="다음 영상 없음"/);

  const fs = require("node:fs");
  const path = require("node:path");
  const videoPlayerSrc = fs.readFileSync(path.join(__dirname, "..", "components", "VideoPlayer.tsx"), "utf8");
  assert.match(videoPlayerSrc, /if \(first && first\.id !== currentId\)/);
  assert.doesNotMatch(videoPlayerSrc, /sequentialTarget\(mini\)/);
});
