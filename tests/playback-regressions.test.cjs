const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { modules } = require("./helpers.cjs");

// Drive component callbacks without a DOM. Each mounted component has its own hook state.
function componentHooks() {
  const slots = [];
  let index = 0;
  let effects = [];
  let layouts = [];
  const react = {
    ...React,
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: fn => effects.push(fn),
    useLayoutEffect: fn => layouts.push(fn),
    useId: () => `test-${index++}`,
    useSyncExternalStore: (_subscribe, _getSnapshot, getServerSnapshot) => getServerSnapshot(),
    useRef(initial) {
      const position = index++;
      return slots[position] ??= { current: initial };
    },
    useState(initial) {
      const position = index++;
      if (!(position in slots)) slots[position] = typeof initial === "function" ? initial() : initial;
      return [slots[position], next => {
        slots[position] = typeof next === "function" ? next(slots[position]) : next;
      }];
    },
  };
  return {
    react,
    reset() { slots.length = 0; },
    render(component, props) {
      index = 0;
      effects = [];
      layouts = [];
      return component(props);
    },
    commit() { layouts.forEach(fn => fn()); effects.forEach(fn => fn()); },
    commitLayout() { layouts.forEach(fn => fn()); },
  };
}

function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(child => elements(child, predicate));
  if (!React.isValidElement(tree)) return [];
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.props.children, predicate)];
}

test("이어보기 숨김 응답 전에는 카드를 유지하고 실행 취소로 목록을 복원한다", async t => {
  const hooks = componentHooks();
  const refresh = t.mock.fn();
  const toast = t.mock.fn();
  const ContinueWatching = modules({
    react: hooks.react,
    "next/navigation": { useRouter: () => ({ refresh }) },
    "@/components/Toast": { useToast: () => toast },
    "@/components/WatchLaterButton": { default: () => null, __esModule: true },
    "./WatchShelf.module.css": {},
  })("components/ContinueWatching").default;
  const items = ["a", "b"].map(id => ({ id, title: id, position: 15 }));
  const controls = () => elements(hooks.render(ContinueWatching, { items }),
    el => el.type === "button" && el.props.className.includes("continue-remove")).map(el => el.props);
  let finish;
  const request = t.mock.method(global, "fetch", () => new Promise(resolve => { finish = resolve; }));

  const first = controls()[0].onClick();
  assert.deepEqual(controls().map(b => b.disabled), [true, false]);
  assert.deepEqual(request.mock.calls[0].arguments, ["/api/progress/a/shelf", { method: "PUT" }]);
  finish({ ok: false });
  await first;
  assert.deepEqual(controls().map(b => b.disabled), [false, false]);
  assert.equal(toast.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 0);

  const retry = controls()[0].onClick();
  finish({ ok: true, json: async () => ({ token: "hide-a" }) });
  await retry;
  assert.deepEqual(controls().map(b => b["aria-label"]), ["b 이어보기 목록에서 지우기"]);
  assert.equal(refresh.mock.callCount(), 1);
  const undo = toast.mock.calls[1].arguments[2];
  assert.equal(undo.label, "실행 취소");
  const restoring = undo.run();
  assert.deepEqual(request.mock.calls[2].arguments, ["/api/progress/a/shelf", {
    method: "DELETE", headers: { "Content-Type": "application/json" }, body: '{"token":"hide-a"}',
  }]);
  finish({ ok: true });
  await restoring;
  assert.deepEqual(controls().map(b => b["aria-label"]), ["a 이어보기 목록에서 지우기", "b 이어보기 목록에서 지우기"]);
  assert.equal(refresh.mock.callCount(), 2);
});

test("음악 파일의 화면 속 화면에서 같은 창으로 이전·다음 곡을 넘긴다", async t => {
  const hooks = componentHooks();
  const handlers = new Map();
  const navigations = [];
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const pipDocument = {
    createElement: () => ({}),
    body: {
      replaceChildren(video) { video.ownerDocument = pipDocument; },
      setAttribute() {},
    },
  };
  const pipWindow = Object.assign(new EventTarget(), { document: pipDocument });
  const video = Object.assign(new EventTarget(), {
    ownerDocument: page, paused: true, duration: 60, currentTime: 17, setAttribute() {},
    async play() { this.paused = false; },
  });
  const globals = {
    document: page,
    window: new EventTarget(),
    navigator: { mediaSession: { setActionHandler: (action, handler) => handlers.set(action, handler) } },
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(global, name, previous); else delete global[name]; });
  }
  const noop = () => null;
  const Player = modules({
    react: hooks.react,
    "./local-compact.css": {},
    "./PlaybackRecovery.module.css": {},
    "@/components/PlaybackTabs": { __esModule: true, default: noop },
    "react-dom": { createPortal: (content, layer) => React.createElement("div", { layer }, content) },
    "next/navigation": { useRouter: () => ({ push: href => navigations.push(href) }) },
    "@/lib/use-ui-theme": { useUiTheme: () => ({ theme: {} }) },
    "@/lib/count-view": { countView: noop },
    "@/lib/doc-pip": {
      documentPip: () => ({}),
      openDocPipWindow: async () => pipWindow,
      takeParkedPipWindow: () => null,
    },
    "@/components/useMiniPlayerAccent": { useMiniPlayerAccent: noop },
    "@/components/useAutoSubtitles": { useAutoSubtitles: () => ({ cueCount: 0 }) },
    "@/components/ReactionBar": { ReactionBar: noop, ReactionOverlay: noop, useMediaReactions: () => ({ floating: [], buckets: [] }) },
    ...Object.fromEntries(["Icon", "LyricsPanel", "MiniPlayerLyrics", "SegmentMarkers", "SceneBar", "ChapterList", "OutfitPanel", "TranscriptPanel", "ShareSceneButton", "FourCutExporter"].map(name => [`@/components/${name}`, noop])),
  })("components/VideoPlayer.tsx").default;
  const props = {
    mediaId: "b", src: "/songs/b.mp3", isLocalVideo: false,
    queue: { items: ["a", "b", "c"].map(id => ({ id, title: `곡 ${id}` })), listQuery: "?list=music", total: 3 },
  };
  const render = () => {
    const tree = hooks.render(Player, props);
    elements(tree, el => el.type === "video")[0].props.ref.current = video;
    hooks.commit();
    return tree;
  };
  const skip = (tree, direction) => elements(tree, el => el.props.className === `pip-nav-btn is-${direction}`)[0].props;
  const source = tree => elements(tree, el => el.type === "video")[0].props.src;

  render();
  handlers.get("enterpictureinpicture")();
  await new Promise(resolve => setImmediate(resolve));
  let tree = render();
  assert.equal(video.ownerDocument, pipDocument);
  assert.equal(skip(tree, "prev").disabled, false);
  assert.equal(skip(tree, "next").disabled, false);
  skip(tree, "next").onClick();
  tree = render();
  assert.equal(source(tree), "/api/stream?id=c&type=video");
  elements(tree, el => el.type === "video")[0].props.onLoadedMetadata();
  assert.equal(video.currentTime, 0);
  assert.equal(video.paused, false);
  // 순차 재생은 마지막 곡(c)에서도 첫 곡(a)으로 순환하므로 다음 버튼·nexttrack이 유지된다
  assert.equal(skip(tree, "next").disabled, false);
  assert.equal(typeof handlers.get("nexttrack"), "function");
  skip(tree, "prev").onClick();
  assert.equal(source(render()), "/api/stream?id=b&type=video");
  handlers.get("previoustrack")();
  assert.equal(source(render()), "/api/stream?id=a&type=video");
  handlers.get("nexttrack")();
  assert.equal(source(render()), "/api/stream?id=b&type=video");
  assert.deepEqual(navigations, []);
});

test("모바일 로컬 플레이어는 한 줄의 재생 버튼과 접히는 설정을 표시한다", () => {
  const hooks = componentHooks();
  let compact = true;
  const PlaybackTabs = () => null;
  const noop = () => null;
  const Player = modules({
    react: {
      ...hooks.react,
      useSyncExternalStore: (_subscribe, getSnapshot, getServerSnapshot) =>
        getSnapshot.name === "isCompactPlayer" ? compact : getServerSnapshot(),
    },
    "./local-compact.css": {},
    "./PlaybackRecovery.module.css": {},
    "next/navigation": { useRouter: () => ({ push() {} }) },
    "@/components/PlaybackTabs": { __esModule: true, default: PlaybackTabs },
    "@/components/useAutoSubtitles": { useAutoSubtitles: () => ({ cueCount: 0 }) },
    "@/components/ReactionBar": { ReactionBar: noop, ReactionOverlay: noop, useMediaReactions: () => ({ floating: [], buckets: [] }) },
    ...Object.fromEntries(["Icon", "LyricsPanel", "MiniPlayerLyrics", "SegmentMarkers", "SceneBar", "ChapterList", "OutfitPanel", "TranscriptPanel", "ShareSceneButton", "FourCutExporter"].map(name => [`@/components/${name}`, noop])),
  })("components/VideoPlayer.tsx").default;
  const header = React.createElement("h1", null, "저장한 곡");
  const props = { mediaId: "song", src: "/song.mp3", isLocalVideo: false, header };
  const byClass = (tree, name) => elements(tree, el => el.props.className === name)[0];
  const scenePanels = tree => elements(tree, el => el.props["data-play-panel"] === "scenes");

  let tree = hooks.render(Player, props);
  const controls = byClass(tree, "local-player-controls");
  // 음성만 듣기 버튼은 로컬 영상에만 있어 음악 파일에서는 빈 자리(false)로 빠진다
  const items = [].concat(controls.props.children).filter(Boolean);
  const settingsButton = items[4];
  // 재생 순서는 <label> 안의 <select>가 이름을 가진다 (아이콘·글자 뒤)
  assert.deepEqual(items.map(item => item.props["aria-label"] ?? [].concat(item.props.children).find(child => child?.props?.["aria-label"]).props["aria-label"]),
    ["이전 영상", "재생", "다음 영상", "재생 순서", "재생 설정"]);
  const flow = elements(tree, el => el.type === "h1" || el === controls || el.type === PlaybackTabs);
  assert.deepEqual(flow.map(el => el.type), ["h1", "div", PlaybackTabs]);
  assert.equal(byClass(tree, "player-toolbar").props.hidden, true);
  assert.equal(scenePanels(tree).length, 1);
  assert.equal(elements(scenePanels(tree), el => el.type === "h1" || el.type === PlaybackTabs).length, 0);
  settingsButton.props.onClick();
  tree = hooks.render(Player, props);
  assert.equal(byClass(tree, "player-toolbar").props.hidden, false);
  assert.equal([].concat(byClass(tree, "local-player-controls").props.children).filter(Boolean)[4].props["aria-expanded"], true);

  elements(tree, el => el.type === PlaybackTabs)[0].props.setSettingsOpen(false);
  tree = hooks.render(Player, props);
  assert.equal(byClass(tree, "player-toolbar").props.hidden, true);
  tree = hooks.render(Player, { ...props, mini: true });
  assert.equal(byClass(tree, "local-player-controls"), undefined);
  assert.ok(byClass(tree, "mini-player-controls"));
  compact = false;
  tree = hooks.render(Player, props);
  assert.equal(byClass(tree, "local-player-controls"), undefined);
  assert.equal(byClass(tree, "player-toolbar").props.hidden, false);
});

test("늦게 도착한 미리보기의 제목과 길이는 새 링크 등록에 쓰이지 않는다", async t => {
  const hooks = componentHooks();
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let resolvePreview, registered, previewSignal;
  global.fetch = async (url, options) => {
    if (url === "/api/media/metadata") {
      previewSignal = options.signal;
      return new Promise(resolve => { resolvePreview = resolve; });
    }
    registered = JSON.parse(options.body);
    return Response.json({ media: { id: "added" } });
  };
  const noop = () => null;
  const Add = modules({
    react: hooks.react,
    "@/app/providers": { useSession: () => ({ id: "owner" }) },
    "@/components/Toast": { useToast: () => noop },
    "@/lib/use-taxonomy": { useTaxonomy: () => ({ personNames: [], tagNames: [] }) },
    "@/lib/use-downloads": { useDownloads: () => ({ jobs: [] }), refreshDownloads: noop },
    ...Object.fromEntries(["Icon", "DownloadList", "PersonOptions", "TagSuggestions"].map(name => [`@/components/${name}`, noop])),
  })("app/add/page.tsx").default;
  let view = hooks.render(Add);
  function change(value) {
    elements(view, el => el.props.type === "url")[0].props.onChange({ target: { value } });
    view = hooks.render(Add);
  }
  change("https://example.com/a.mp4");
  elements(view, el => el.type === "form" && el.props.className === "url-row")[0].props.onSubmit({ preventDefault() {} });
  change("https://example.com/b.mp4");
  assert.equal(previewSignal.aborted, true);
  resolvePreview(Response.json({ title: "A", durationSec: 88, duplicate: { id: "a" } }));
  await new Promise(resolve => setImmediate(resolve));
  view = hooks.render(Add);
  const save = elements(view, el => el.type === "button" && el.props.className === "btn btn-primary btn-lg btn-block")[0];
  assert.equal(save.props.disabled, false);
  await save.props.onClick();
  assert.equal(registered.url, "https://example.com/b.mp4");
  assert.equal(registered.title, undefined);
  assert.equal(registered.durationSec, undefined);
});

test("링크 전환 실패가 그사이 열린 영상을 덮어쓰지 않는다", t => {
  const hooks = componentHooks();
  const oldWindow = global.window;
  t.after(() => { global.window = oldWindow; });
  global.window = { dispatchEvent() {} };
  const { PersistentPlayerProvider } = modules({
    react: hooks.react, "next/navigation": { usePathname: () => "/library", useRouter: () => ({}) },
    "@/app/providers": { useSession: () => null },
    "@/components/VideoPlayer": () => null, "@/components/ExternalMediaPlayer": () => null,
  })("components/PersistentPlayer.tsx");
  let tree;
  function render() {
    tree = hooks.render(PersistentPlayerProvider, { children: null });
    hooks.commitLayout();
    return tree.props.value;
  }
  const register = (context, id) => context.register({ kind: "local", props: { mediaId: id } }, { anchor: {}, setHeight() {} });
  register(render(), "old");
  assert.equal(render().clear(["another"]), undefined);
  const restore = render().clear(["old"]);
  register(render(), "new");
  render();
  restore();
  render();
  const [player] = elements(tree, el => el.props.mediaId);
  assert.equal(player.props.mediaId, "new");
});

test("음성만 듣다가 넘어간 영상의 재생 화면은 듣던 플레이어를 그대로 이어받는다", t => {
  const hooks = componentHooks();
  const oldWindow = global.window;
  t.after(() => { global.window = oldWindow; });
  let switches = 0;
  global.window = { dispatchEvent() { switches++; } };
  const { PersistentPlayerProvider } = modules({
    react: hooks.react, "next/navigation": { usePathname: () => "/play", useRouter: () => ({}) },
    "@/app/providers": { useSession: () => null },
    "@/components/VideoPlayer": () => null, "@/components/ExternalMediaPlayer": () => null,
  })("components/PersistentPlayer.tsx");
  const player = () => {
    const tree = hooks.render(PersistentPlayerProvider, { children: null });
    hooks.commitLayout();
    return { context: tree.props.value, element: elements(tree, el => el.props.mediaId)[0] };
  };
  const open = (id, props) => {
    player().context.register({ kind: "local", props: { mediaId: id, ...props } }, { anchor: {}, setHeight() {} });
    return player().element;
  };
  /** 같은 플레이어에서 id로 넘어간다 */
  const step = (id, handoff) => {
    const { onPlaybackChange, onHandoff } = player().element.props;
    onPlaybackChange(id, true, "");
    if (handoff) onHandoff(id);
  };
  const first = open("a").key;
  step("b", true);
  assert.equal(open("b").key, first);
  step("c", true);
  assert.equal(open("c").key, first);
  assert.equal(switches, 0);
  // 화면이 열리기 전에 다음 곡으로 또 넘어가도 듣던 플레이어를 유지하고, 듣는 곡의 화면도 이어받는다
  step("d", true);
  step("e", true);
  assert.equal(open("d").key, first);
  step("e", true);
  assert.equal(open("e").key, first);
  assert.equal(switches, 0);
  // 이어받기를 알리지 않은 이동(목록에서 다른 영상을 누름)과 정한 장면부터 보는 링크는 새 플레이어로 연다
  const back = open("a").key;
  assert.notEqual(back, first);
  step("b", false);
  assert.notEqual(open("b").key, back);
  step("c", true);
  const before = player().element.key;
  assert.notEqual(open("c", { startAt: 30 }).key, before);
});

test("쇼츠에 있을 때 늦게 준비된 YouTube 플레이어는 재생되지 않는다", async t => {
  const hooks = componentHooks();
  const globals = { window: global.window, document: global.document };
  t.after(() => Object.assign(global, globals));
  global.window = { location: { hash: "#fixture" }, localStorage: { getItem: () => null }, addEventListener() {} };
  global.document = { addEventListener() {}, createElement: () => ({}) };
  let resolveApi, options;
  const noop = () => null;
  const Player = modules({
    react: hooks.react, "./ExternalMediaPlayer.module.css": {}, "next/navigation": { useRouter: () => ({}) },
    "@/components/ReactionBar": { useMediaReactions: () => ({ floating: [], buckets: [] }) },
    "@/components/Toast": { useToast: () => noop },
    "@/lib/youtube-iframe-api": { clearYouTubeCaptions: noop, loadYouTubeIframeApi: () => new Promise(resolve => { resolveApi = resolve; }) },
    ...Object.fromEntries(["Icon", "SceneBar", "ChapterList", "SegmentMarkers", "LyricsPanel", "ShareSceneButton", "UpgradeToLocalButton"].map(name => [`@/components/${name}`, noop])),
  })("components/ExternalMediaPlayer.tsx").default;
  const props = { mediaId: "test", title: "test", playback: { kind: "youtube", videoId: "test" }, autoPlay: true, mini: true, pauseForShorts: true };
  const tree = hooks.render(Player, props);
  const iframe = elements(tree, el => el.props["aria-label"] === "test YouTube 플레이어")[0];
  iframe.props.ref.current = { replaceChildren() {} };
  hooks.commit();
  resolveApi({ Player: class { constructor(_host, init) { options = init; } } });
  await new Promise(resolve => setImmediate(resolve));
  const calls = [];
  options.events.onReady({ target: { getDuration: () => 90, playVideo: () => calls.push("play"), pauseVideo: () => calls.push("pause") } });
  assert.equal(options.playerVars.autoplay, 0);
  assert.deepEqual(calls, ["pause"]);
});

test("함께 재생에서 원본으로 바꿔도 양쪽 재생 시각을 그대로 사용한다", () => {
  const parent = componentHooks();
  const before = componentHooks();
  const after = componentHooks();
  const component = hooks => modules({
    react: hooks.react,
    "next/link": () => null, "./StageSplitCompare.module.css": {},
  })("components/StageSplitCompare.tsx").default;
  const compare = component(parent);
  const stages = ["left", "right"].map(id => ({ id, title: id, lowQualityReady: true, timing: { lyrics: null, markers: [] } }));
  const props = { stages, startAt: 20 };
  const initial = parent.render(compare, props);
  const initialPlayer = before.render(component(before), props).type;
  before.reset();
  const previous = before.render(initialPlayer, initial.props);
  const attachVideos = tree => {
    const elementsInTree = elements(tree, el => el.type === "video");
    const videos = [120, 180].map(duration => ({ duration, currentTime: 0, error: null }));
    elementsInTree.forEach((video, index) => video.props.ref(videos[index]));
    elementsInTree[0].props.onLoadedMetadata();
    return { videos, elementsInTree };
  };
  const { videos, elementsInTree } = attachVideos(previous);
  assert.deepEqual(videos.map(video => video.currentTime), [20, 30]);
  videos[0].currentTime = 50;
  videos[1].currentTime = 60;
  elementsInTree[1].props.onError();
  const fallback = parent.render(compare, props);
  const fallbackPlayer = after.render(component(after), props).type;
  after.reset();
  const remounted = after.render(fallbackPlayer, fallback.props);
  assert.deepEqual(attachVideos(remounted).videos.map(video => video.currentTime), [50, 60]);
});

test("로그인 및 시크릿 모드에서 작업 센터와 검색의 키가 겹치지 않는다", () => {
  const hooks = componentHooks();
  const session = { id: "owner", username: "owner", role: "ADMIN", secretMode: false };
  const Nav = modules({
    react: hooks.react,
    "@/app/providers": { useSession: () => session },
    "next/navigation": { usePathname: () => "/library", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) },
    "@/components/Toast": { useToast: () => () => {} },
    "@/lib/use-downloads": { useDownloads: () => ({ active: 0 }) },
    "@/components/MobileShortcuts": { useMobileShortcuts: () => ({ tabs: [] }) },
    "@/components/Icon": () => null,
    "@/components/SecretModeToggle": () => null,
    "@/components/ThemeQuickSwitch": () => null,
    "@/lib/use-new-since": {},
    "@/components/WorkCenter": () => null,
    "@/components/CommandPalette": () => null,
  })("components/Nav.tsx").default;
  function keys() {
    const boundNav = hooks.render(Nav).props.children.type();
    const tree = hooks.render(boundNav.type, boundNav.props);
    const bar = elements(tree, el => el.props.className === "nav-quick-tools")[0];
    const result = bar.props.children.filter(el => el?.key != null).map(el => el.key);
    assert.equal(result.length, 2);
    assert.equal(new Set(result).size, 2);
    return result;
  }
  const normal = keys();
  session.secretMode = true;
  assert.ok(keys().every(key => !normal.includes(key)));
});

test("설정의 각 도구는 고유한 키를 사용하고 계정이나 시크릿 모드가 바뀌면 초기화된다", () => {
  const hooks = componentHooks();
  const session = { id: "owner", role: "ADMIN", secretMode: false };
  const components = ["Icon", "LibraryTools", "DiscoveryConnection", "SystemStatus", "RecoveryTools",
    "MediaFileBackupTools", "LocalImportTools", "FileIntegrity", "StorageInspection", "ThemeStudio"];
  const Settings = modules({
    react: hooks.react,
    "@/app/providers": { useSession: () => session },
    "@/lib/use-downloads": {},
    "@/app/storage-inspection.css": {},
    ...Object.fromEntries(components.map(name => ["@/components/" + name, () => null])),
  })("app/settings/page.tsx").default;
  function keys() {
    const view = hooks.render(Settings);
    const result = view.props.children.filter(child => child?.key != null).map(child => child.key);
    assert.equal(result.length, session.role === "ADMIN" ? 4 : 2);
    assert.equal(new Set(result).size, result.length);
    return result;
  }
  const normal = keys();
  session.secretMode = true;
  const secret = keys();
  assert.ok(secret.every(key => !normal.includes(key)));
  session.id = "another";
  session.role = "USER";
  assert.ok(keys().every(key => !secret.includes(key)));
});

test("재생 탭을 바꾸면 설정이 닫히고 새 영상은 다음 영상부터 표시한다", t => {
  const hooks = componentHooks();
  const win = Object.assign(new EventTarget(), { location: { hash: "" } });
  const before = {window: global.window, document: global.document};
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete global[name]; else global[name] = value;
    }
  });
  global.window = win;
  global.document = { querySelector: () => null };
  const { default: Tabs, openPlaybackPanel } = modules({ react: hooks.react, "@/components/Icon": () => null })("components/PlaybackTabs.tsx");
  let settings = true;
  const props = { mediaId: "first", hasLyrics: true, setSettingsOpen: open => { settings = open; } };
  const render = () => hooks.render(Tabs, props);
  const initial = render();
  hooks.commitLayout();
  assert.equal(initial.props["data-panel"], "next");
  elements(initial, el => el.props.children === "가사·장면")[0].props.onClick();
  assert.equal(settings, false);
  assert.equal(render().props["data-panel"], "scenes");
  openPlaybackPanel("comments");
  assert.equal(render().props["data-panel"], "comments");
  props.mediaId = "second";
  props.hasScenes = false;
  assert.equal(render().props["data-panel"], "next");
  assert.equal(elements(render(), el => el.props.children === "가사·장면").length, 0);
});
test("저장소가 다시 연결되면 미니 플레이어에서 이전 위치와 재생 상태를 복원한다", async t => {
  const hooks = componentHooks();
  const noop = () => null;
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  for (const [name, value] of Object.entries({ document: page, window: new EventTarget() })) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(global, name, previous); else delete global[name]; });
  }
  const recovery = modules({ "./PlaybackRecovery.module.css": {} })("components/PlaybackRecovery.tsx");
  const Player = modules({
    react: hooks.react,
    "./local-compact.css": {},
    "@/lib/media-session-hold": Object.fromEntries(["playSilence", "stopSilence", "sessionPlaying", "sessionPaused", "sessionStopped"].map(name => [name, noop])),
    "@/components/PlaybackRecovery": {
      __esModule: true,
      ...recovery,
      probePlaybackRecovery: (probe, signal, onRetry) => recovery.probePlaybackRecovery(probe, signal, onRetry, async () => {}),
    },
    "next/navigation": { useRouter: () => ({ push() {} }) },
    "@/components/PlaybackTabs": { __esModule: true, default: noop },
    "@/components/useMiniPlayerAccent": { useMiniPlayerAccent: noop },
    "@/components/useAutoSubtitles": { useAutoSubtitles: () => ({ cueCount: 0 }) },
    "@/components/ReactionBar": { ReactionBar: noop, ReactionOverlay: noop, useMediaReactions: () => ({ floating: [], buckets: [] }) },
    ...Object.fromEntries(["Icon", "LyricsPanel", "MiniPlayerLyrics", "SegmentMarkers", "SceneBar", "ChapterList", "OutfitPanel", "TranscriptPanel", "ShareSceneButton", "FourCutExporter"].map(name => [`@/components/${name}`, noop])),
  })("components/VideoPlayer.tsx").default;
  let probes = 0;
  t.mock.method(global, "fetch", async url => {
    assert.equal(url, "/api/media/nas/availability");
    const status = ++probes % 2 ? "unavailable" : "available";
    return { ok: true, json: async () => ({ status, canReconnect: false }) };
  });
  let notifyLoaded;
  const video = Object.assign(new EventTarget(), {
    ownerDocument: page, duration: 120, currentTime: 0, readyState: 1, paused: true, error: null,
    setAttribute() {},
    async play() { this.paused = false; },
    pause() { this.paused = true; },
    load() {
      this.currentTime = 0;
      this.readyState = 0;
      this.paused = true;
      this.error = null;
      notifyLoaded();
    },
  });
  const render = () => {
    const tree = hooks.render(Player, { mediaId: "nas", src: "/api/stream?id=nas&type=video", isLocalVideo: false, mini: true });
    const props = elements(tree, el => el.type === "video")[0].props;
    props.ref.current = video;
    return props;
  };

  render();
  hooks.commit();
  render().onLoadedMetadata();
  for (const playing of [true, false]) {
    video.currentTime = 42;
    video.paused = !playing;
    const player = render();
    if (playing) player.onPlay();
    else player.onPause();
    const restored = new Promise(resolve => { notifyLoaded = resolve; });
    video.error = { code: 2 };
    video.paused = true;
    player.onError();
    await restored;
    video.readyState = 1;
    render().onLoadedMetadata();
    assert.equal(video.currentTime, 42);
    assert.equal(video.paused, !playing);
  }
  assert.equal(probes, 4);
});

test("모바일 재생 탭 패널은 내부 max-height로 페이지 상하 스크롤을 가두지 않는다", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "../app/compact-playback.css"), "utf8");
  const globalsCss = fs.readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");
  const tabsSource = fs.readFileSync(path.join(__dirname, "../components/PlaybackTabs.tsx"), "utf8");
  const videoPlayerSource = fs.readFileSync(path.join(__dirname, "../components/VideoPlayer.tsx"), "utf8");
  const moreMenuSource = fs.readFileSync(path.join(__dirname, "../components/PlayMoreMenu.tsx"), "utf8");
  const navSource = fs.readFileSync(path.join(__dirname, "../components/Nav.tsx"), "utf8");
  const fourCutCss = fs.readFileSync(path.join(__dirname, "../components/FourCutExporter.module.css"), "utf8");

  assert.doesNotMatch(css, /--play-room/);
  assert.doesNotMatch(css, /overscroll-behavior-y\s*:\s*contain/);
  assert.match(css, /body:has\(\.playback-tabs\)\s*\.play-extras,\s*body:has\(\.playback-tabs\[data-panel="scenes"\]\)\s*\[data-play-panel="scenes"\]\s*\{[^}]*display:\s*flex;/);
  assert.match(css, /is-manually-minimized\)\s*\.play-extras\s*\{[^}]*padding-bottom:\s*calc\(14rem \+ env\(safe-area-inset-bottom\)\)/);
  assert.doesNotMatch(tabsSource, /--play-room/);

  // 착장 토스트 이동은 더 이상 내부 스크롤 컨테이너로 가정하고 scrollBy하지 않는다
  const outfitJumpBlock = videoPlayerSource.match(/const jumpToOutfitPanel = [\s\S]*?\n  \};/)?.[0] ?? "";
  assert.ok(outfitJumpBlock);
  assert.doesNotMatch(outfitJumpBlock, /container\.scrollBy/);
  assert.match(outfitJumpBlock, /panel\.scrollIntoView/);

  // PlayMoreMenu는 body 포털 + fixed + overflow-y: auto + [hidden] 숨김 + scroll 리스너를 갖춘다
  assert.match(moreMenuSource, /createPortal\(/);
  assert.match(moreMenuSource, /addEventListener\("scroll",\s*alignMenu/);
  assert.match(globalsCss, /\.play-more-menu\s*\{[^}]*position:\s*fixed;[^}]*overflow-y:\s*auto;[^}]*z-index:\s*120;/s);
  assert.match(globalsCss, /\.play-more-menu\[hidden\]\s*\{\s*display:\s*none;\s*\}/);

  // 본문 인라인 패널(.lyrics-lines, 모바일 .library-subtitle-panel)은 바깥 스크롤을 막지 않는다
  const lyricsBlock = globalsCss.match(/\.lyrics-lines\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(lyricsBlock);
  assert.doesNotMatch(lyricsBlock, /overscroll-behavior:\s*contain/);
  const mobileSubtitleBlock = globalsCss.match(/@media \(max-width: 640px\)\s*\{[\s\S]*?\.library-subtitle-panel\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(mobileSubtitleBlock);
  assert.doesNotMatch(mobileSubtitleBlock, /overscroll-behavior:\s*contain/);

  // Nav 드로어/프로필 메뉴는 pathname 변경 시 자동으로 닫힌다
  assert.match(navSource, /const open = drawerPath === routeKey;/);
  assert.match(navSource, /const menuOpen = menuPath === routeKey;/);

  // FourCutExporter 모바일 하단 시트 헤더는 스크롤을 막지 않는다
  assert.match(fourCutCss, /@media \(max-width: 760px\)[\s\S]*?\.header\s*\{[^}]*touch-action:\s*auto;/);
});

test("자동 화질이 끊김으로 720p·480p까지 내려가면 같은 주소에서 다시 열 때 그 단계부터 튼다", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../components/VideoPlayer.tsx"), "utf8");
  // 내릴 때 기억하고(주소별·6시간), 열 때 읽어 시작 단계로 쓴다
  assert.match(source, /setStruggling480\(true\);\s*saveAutoLow\(480\)/);
  assert.match(source, /setStruggling\(true\);\s*saveAutoLow\(720\)/);
  assert.match(source, /const autoLowTier = loadAutoLow\(\);[\s\S]{0,120}setStruggling480\(current => current \|\| autoLowTier === 480\)/);
  assert.match(source, /saved\.host !== location\.host/);
  assert.match(source, /AUTO_LOW_TTL_MS = 6 \* 60 \* 60 \* 1000/);
  // 화질을 직접 고르면 기억을 지운다
  assert.match(source, /savePrefs\(\{ quality: value \}\);[\s\S]{0,120}saveAutoLow\(null\)/);
});

test("화면 뒤에서 네비 안내처럼 밖에서 멈추면 잠깐 재생 중으로 알리고, 직접 멈추면 바로 푼다", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = { playbackState: "none" };
  const page = { hidden: true };
  for (const [name, value] of Object.entries({ navigator: { mediaSession: session }, document: page })) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, { value, configurable: true, writable: true });
    t.after(() => previous ? Object.defineProperty(global, name, previous) : delete global[name]);
  }
  const { sessionPlaying, sessionPaused, sessionStopped, SESSION_HOLD_MS } = modules()("lib/media-session-hold.ts");

  // 안내로 멈췄다가 다시 재생: 계속 재생 중이고, 앞의 멈춤 때문에 나중에 풀리지도 않는다
  sessionPlaying();
  sessionPaused();
  assert.equal(session.playbackState, "playing");
  sessionPlaying();
  t.mock.timers.tick(SESSION_HOLD_MS);
  assert.equal(session.playbackState, "playing");

  // 다시 재생되지 않으면 잠시 뒤 푼다
  sessionPaused();
  t.mock.timers.tick(SESSION_HOLD_MS);
  assert.equal(session.playbackState, "none");

  // 단추·잠금 화면·취침 타이머로 멈춘 것은 뒤따르는 pause 이벤트에서도 푼 채로 둔다
  sessionPlaying();
  sessionStopped();
  sessionPaused();
  assert.equal(session.playbackState, "none");

  // 화면을 보고 있을 때는 권한을 잃지 않으므로 유지하지 않는다
  sessionPlaying();
  page.hidden = false;
  sessionPaused();
  assert.equal(session.playbackState, "none");
});

test("화면 뒤에서는 다음 소리가 나올 때까지 무음을 틀고, 소리가 나오거나 이 앱에서 멈추거나 너무 오래되면 끈다", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const players = [];
  class Audio {
    constructor(src) { this.src = src; this.paused = true; players.push(this); }
    async play() { this.paused = false; }
    pause() { this.paused = true; }
  }
  const page = { hidden: false };
  for (const [name, value] of Object.entries({ navigator: { mediaSession: { playbackState: "none" } }, document: page, Audio })) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    Object.defineProperty(global, name, { value, configurable: true, writable: true });
    t.after(() => previous ? Object.defineProperty(global, name, previous) : delete global[name]);
  }
  let wav;
  t.mock.method(URL, "createObjectURL", blob => { wav = blob; return "blob:silence"; });
  const { playSilence, stopSilence, sessionStopped, SILENCE_MAX_MS } = modules()("lib/media-session-hold.ts");

  playSilence();
  assert.equal(players.length, 0);
  page.hidden = true;
  playSilence();
  playSilence();
  assert.equal(players.length, 1);
  const [silence] = players;
  assert.deepEqual([silence.src, silence.loop, silence.paused], ["blob:silence", true, false]);
  assert.equal(wav.size, 44 + 80_000); // 10초: 5초 이하면 크롬이 권한을 주지 않는다
  stopSilence();
  assert.equal(silence.paused, true);

  playSilence();
  assert.equal(silence.paused, false);
  sessionStopped();
  assert.equal(silence.paused, true);

  playSilence();
  t.mock.timers.tick(SILENCE_MAX_MS - 1);
  assert.equal(silence.paused, false);
  t.mock.timers.tick(1);
  assert.equal(silence.paused, true);
});
