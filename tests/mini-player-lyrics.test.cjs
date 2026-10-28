const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { modules } = require('./helpers.cjs');
const load = modules();
const MiniPlayerLyrics = load('components/MiniPlayerLyrics.tsx').default;
const { parseLyrics, activeLyricIndex } = load('lib/lyrics.ts');

test('작은 플레이어 가사는 현재 줄 전체와 추정 표시를 안전한 텍스트로 보여 준다', () => {
  const text = '긴 가사도 줄바꿈으로 모두 읽을 수 있습니다. '.repeat(8) + '<가사>&\n둘째 줄';
  const html = renderToStaticMarkup(React.createElement(MiniPlayerLyrics, { cue: { start: 1, end: 3, text, estimated: true } }));
  assert.match(html, /aria-label="현재 재생 가사"/);
  assert.match(html, /추정 시간/);
  assert.ok(html.includes(text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')));
});

test('시간 이동과 가사 사이 빈 구간에서 이전 가사를 계속 표시하지 않는다', () => {
  const { cues } = parseLyrics('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n첫 가사\n\n00:00:05.000 --> 00:00:07.000\n다음 가사');
  for (const [time, expected] of [[0, null], [1.5, '첫 가사'], [4, null], [5.5, '다음 가사'], [8, null]]) {
    const html = renderToStaticMarkup(React.createElement(MiniPlayerLyrics, { cue: cues[activeLyricIndex(cues, time, 0)] }));
    if (expected) assert.ok(html.includes(expected));
    else { assert.doesNotMatch(html, /첫 가사|다음 가사|추정 시간/); assert.match(html, /<p><\/p>/); }
  }
});
