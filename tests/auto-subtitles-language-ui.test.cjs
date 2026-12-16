const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

function player(status, language, cueCount = 0, canEdit = true) {
  const Empty = () => null;
  const auto = { status, language, active: false, untranslated: 0, cueCount, notice: "", summary: "", ranges: "", start() {}, stop() {}, refresh() {} };
  const load = modules({
    "./local-compact.css": {},
    "./PlaybackRecovery.module.css": {},
    "@/components/PlaybackTabs": { __esModule: true, default: Empty },
    "next/navigation": { useRouter: () => ({ push() {} }) },
    "@/components/Icon": { __esModule: true, default: Empty },
    "@/components/LyricsPanel": { __esModule: true, default: Empty },
    "@/components/MiniPlayerLyrics": { __esModule: true, default: Empty },
    "@/components/SegmentMarkers": { __esModule: true, default: Empty },
    "@/components/SceneBar": { __esModule: true, default: Empty },
    "@/components/ChapterList": { __esModule: true, default: Empty },
    "@/components/OutfitPanel": { __esModule: true, default: Empty },
    "@/components/TranscriptPanel": { __esModule: true, default: Empty },
    "@/components/FourCutExporter": { __esModule: true, default: Empty },
    "@/components/ReactionBar": {
      __esModule: true,
      ReactionBar: Empty,
      ReactionOverlay: Empty,
      useMediaReactions: () => ({ buckets: [], total: 0, showOverlay: true, setShowOverlay() {}, floating: [], stamp: async () => {}, sending: false }),
    },
    "@/components/useAutoSubtitles": { AUTO_TRACK_LANG: "ko-auto", AUTO_TRACK_LABEL: "한국어 (자동 번역)", useAutoSubtitles: () => auto },
  });
  const VideoPlayer = load("components/VideoPlayer.tsx").default;
  return renderToStaticMarkup(React.createElement(VideoPlayer, { mediaId: "video", src: "/video", autoSubtitles: { available: true, canStart: canEdit, status } }));
}

test("한국어로 감지된 영상은 일본어를 선택해 자막을 다시 만들 수 있다", () => {
  const html = player("done", "ko");
  assert.match(html, /번역할 영상의 원문 언어/);
  assert.match(html, /value="ja"[^>]*>원문 일본어/);
  assert.match(html, /자막 다시 만들기/);
  assert.doesNotMatch(html, /번역 안 된 0줄 다시 번역/);
});

test("자막이 있을 때 완료 또는 일시 중지 상태에서 SRT 저장을 표시한다", () => {
  assert.doesNotMatch(player("none", null), /번역 자막 저장 \(SRT\)/);
  for (const status of ["paused", "done"]) {
    const html = player(status, "ja", 3);
    assert.match(html, /번역 자막 저장 \(SRT\)/);
    assert.match(html, /href="\/api\/media\/video\/auto-subtitles\/export"/);
  }
});

test("자막 불러오기는 영상 편집 권한이 있는 사용자에게 표시한다", () => {
  assert.match(player("none", null), /<details class="player-subtitle-tools"><summary[^>]*>자막 관리<\/summary>.*자막 불러오기.*<\/details>/);
  assert.doesNotMatch(player("none", null, 0, false), /자막 관리|자막 불러오기/);
});

test("처음 시작할 때 원문 언어를 선택할 수 있으며, 번역을 완료한 영상은 기존처럼 표시한다", () => {
  const fresh = player("none", null);
  assert.match(fresh, /원문 언어 자동/);
  assert.match(fresh, /원문 일본어/);
  assert.match(fresh, /번역 자막 만들기/);
  const done = player("done", "ja");
  assert.doesNotMatch(done, /원문 언어 자동|자막 다시 만들기/);
});
