const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { modules } = require('./helpers.cjs');
let currentPlayback = null;

const load = modules({
  'next/navigation': { useRouter: () => ({ refresh() {} }) },
  '@/components/Toast': { useToast: () => () => {} },
  '@/components/PersistentPlayer': { useCurrentPlayback: () => currentPlayback },
  './PlaylistAlbumCover.module.css': { cover: 'album-cover', photos: 'album-photos', photo: 'album-photo', placeholder: 'album-placeholder', tab: 'album-tab', count: 'album-count' },
  'next/link': { __esModule: true, default: ({ children, ...props }) => React.createElement('a', props, children) },
  'next/image': { __esModule: true, default: props => {
    const attributes = { ...props }; delete attributes.fill; delete attributes.unoptimized;
    return React.createElement('img', attributes);
  } },
});
const Library = load('components/PlaylistLibrary.tsx').default;
const Editor = load('components/SmartPlaylists.tsx').default;
const PlaylistEditor = load('components/PlaylistEditor.tsx').default;
const display = load('lib/playlist-display.ts');
const regular = { id: 'manual', name: '무대 모음', count: 3, covers: ['https://example.com/cover.webp', 'https://example.com/another.webp'], firstMediaId: 'm1' };
const smart = { id: 'smart', name: '카리나 미시청', count: 7, covers: ['https://example.com/smart.webp'], firstMediaId: 'm2', query: '?person=카리나&watched=unwatched&days=7' };

test('재생목록 상세 화면은 비어 있거나 영상이 있어도 곡·영상 추가 버튼을 제공한다', () => {
  for (const initialItems of [[], [{ id: 'm1', title: 'More', thumb: null, durationSec: 42, personName: '아일릿' }]]) {
    const html = renderToStaticMarkup(React.createElement(PlaylistEditor, { playlist: { id: 'list', name: '아일릿 신규 앨범' }, initialItems }));
    assert.match(html, /곡·영상 추가<\/button>/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /아일릿 신규 앨범/);
  }
});

test('상세 재생목록은 공통 표지를 한 번 표시하고 해당 목록의 현재 곡만 강조한다', () => {
  const playlist = { id: 'album', name: '새 앨범' };
  const initialItems = [
    { id: 'm1', title: 'More', thumb: '/api/stream?id=m1&type=thumb&v=album' },
    { id: 'm2', title: 'Pop', thumb: '/api/stream?id=m2&type=thumb&v=album' },
    { id: 'm3', title: '공식 뮤직비디오', thumb: 'https://example.com/mv.webp' },
  ];
  const render = () => renderToStaticMarkup(React.createElement(PlaylistEditor, { playlist, initialItems }));
  try {
    currentPlayback = { id: 'm2', listQuery: '?list=album', playing: true };
    const html = render();
    assert.match(html, /class="playlist-jacket-photo" data-album="true"/);
    assert.equal((html.match(/class="playlist-item-thumb"/g) ?? []).length, 1);
    assert.match(html, /class="playlist-item-thumb"><img[^>]+src="https:\/\/example.com\/mv.webp"/);
    assert.match(html, /href="\/play\/m2\?list=album"[^>]*aria-current="true"/);
    assert.match(html, /재생 중/);
    currentPlayback = { ...currentPlayback, listQuery: '?list=other' };
    assert.doesNotMatch(render(), /is-current|aria-current="true"/);
  } finally {
    currentPlayback = null;
  }
});

test('일반·스마트 목록을 같은 카드 목록에 표시하고 표지·영상 수·조건·종류·재생 경로를 제공한다', () => {
  const html = renderToStaticMarkup(React.createElement(Library, { playlists: [regular], smartPlaylists: [smart] }));
  assert.match(html, /aria-label="저장한 재생목록"/);
  assert.match(html, /무대 모음 일반 재생목록 열기/);
  assert.match(html, /카리나 미시청 스마트 재생목록 열기/);
  assert.match(html, /3개/); assert.match(html, /7개/);
  assert.match(html, /인물: 카리나 · 안 본 영상 · 최근 7일 추가/);
  assert.match(html, /src="https:\/\/example.com\/smart.webp"/);
  assert.match(html, /class="album-photos" data-count="2"[^>]*>.*src="https:\/\/example.com\/another.webp"/);
  assert.match(html, /class="album-photos" data-count="1"[^>]*>.*src="https:\/\/example.com\/smart.webp"/);
  assert.equal((html.match(/class="album-tab" aria-hidden="true">스마트/g) ?? []).length, 1);
  assert.match(html, /href="\/play\/m1\?list=manual"/);
  assert.match(html, /href="\/play\/m2\?[^\"]*watched=unwatched[^\"]*from=library"/);
  assert.match(html, /카리나 미시청 스마트 목록 수정/);
  assert.match(html, /aria-label="재생목록 종류"/);
  assert.match(html, /type="search"/);
  assert.doesNotMatch(html, /id="playlist-creator"/); // 스마트 조건 폼은 필요할 때만 펼친다.
});

test('영상이나 기존 목록이 없어도 이름만 입력해 바로 추가할 수 있는 폼을 항상 표시한다', () => {
  for (const playlists of [[], [regular]]) {
    const html = renderToStaticMarkup(React.createElement(Library, { playlists, smartPlaylists: [] }));
    assert.match(html, /<form[^>]*aria-label="새 재생목록 추가"/);
    assert.match(html, /<label[^>]*><span[^>]*>새 재생목록 이름<\/span><input/);
    assert.match(html, /aria-describedby="playlist-create-hint"/);
    assert.match(html, /재생목록 추가<\/button>/);
    assert.match(html, /영상 선택 없이 빈 재생목록을 먼저 만들고/);
    assert.doesNotMatch(html, /일반 목록 만들기<\/button>/);
  }
});

test('빈 일반 재생목록을 카드로 유지하고 보관함에서 영상을 담는 경로를 제공한다', () => {
  const html = renderToStaticMarkup(React.createElement(Library, { playlists: [{ ...regular, count: 0, covers: [], firstMediaId: null }], smartPlaylists: [] }));
  assert.match(html, /무대 모음 일반 재생목록 열기/);
  assert.match(html, /0개/);
  assert.match(html, /아직 담은 영상이 없습니다/);
  assert.match(html, /class="album-placeholder"/);
  assert.match(html, /href="\/library"[^>]*>보관함에서 영상 담기/);
  assert.doesNotMatch(html, /모두 재생/);
});

test('일반 목록이 없고 스마트 목록만 있어도 빈 화면으로 오인하지 않으며 0개 목록도 찾을 수 있다', () => {
  const html = renderToStaticMarkup(React.createElement(Library, { playlists: [], smartPlaylists: [{ ...smart, count: 0, covers: [], firstMediaId: null }] }));
  assert.doesNotMatch(html, /아직 재생목록이 없습니다/);
  assert.match(html, /카리나 미시청/); assert.match(html, /0개/);
  assert.match(html, /현재 조건에 맞는 영상이 없습니다/);
  assert.match(html, /목록 보기/);
  assert.doesNotMatch(html, /href="\/play\//);
});

test('앨범 표지는 같은 인물과 같은 이미지를 거르고 확실히 다른 인물을 세 장까지 담는다', () => {
  const media = (id, personId, thumbnailPath) => ({ id, person: personId ? { id: personId } : null, thumbnailPath });
  const a = 'https://example.com/a.webp';
  const b = 'https://example.com/b.webp';
  const c = 'https://example.com/c.webp';
  const d = 'https://example.com/d.webp';
  const first = media('m1', 'p1', a);
  const repeat = media('m2', 'p1', b);
  const unknown = media('m3', null, b);
  const duplicate = media('m4', 'p2', a);
  const second = media('m5', 'p2', b);
  const third = media('m6', 'p3', c);
  const fourth = media('m7', 'p4', d);
  const missing = media('missing', 'p5', null);
  assert.deepEqual(display.playlistCoverImages([missing, first, repeat, unknown, duplicate, second, third, fourth]), [a, b, c]);
  assert.deepEqual(display.playlistCoverImages([first, repeat, unknown, duplicate]), [a]);
  assert.deepEqual(display.playlistCoverImages([missing, unknown, first]), [b]);
  assert.deepEqual(display.playlistCoverImages([missing]), []);
});

test('스마트 수정 폼에 이름·기본 조건·추가 조건·사용자 지정 기간이 그대로 채워진다', () => {
  const html = renderToStaticMarkup(React.createElement(Editor, { editing: { id: 'saved', name: '오래된 공연', query: '?q=live&person=Artist&tag=무대&days=14&watched=watching&fav=1&res=uhd&sort=height_asc' }, onCreated() {}, onCancel() {} }));
  assert.match(html, /스마트 재생목록 수정/); assert.match(html, /변경 사항 저장/);
  for (const value of ['오래된 공연', 'live', 'Artist', '무대']) assert.ok(html.includes(`value="${value}"`));
  for (const value of ['14', 'watching', 'uhd', 'height_asc']) assert.ok(html.includes(`value="${value}" selected=""`));
  assert.match(html, /type="checkbox" checked=""/);
  assert.match(html, /취소/);
});

test('조건 요약과 바로 재생 주소가 저장한 전체 조건을 유지한다', () => {
  const query = '?tag=Live&fav=1&res=fhd&sort=durationSec_asc&days=30';
  assert.deepEqual(display.smartPlaylistConditions(query), ['태그: Live', '최근 30일 추가', '즐겨찾기만', '1080p', '길이 짧은순']);
  assert.deepEqual(display.smartPlaylistConditions(''), ['전체 영상']);
  const params = new URLSearchParams(display.smartPlaylistPlayQuery(query));
  for (const [key, value] of new URLSearchParams(query)) assert.equal(params.get(key), value);
  assert.equal(params.get('from'), 'library');
});
