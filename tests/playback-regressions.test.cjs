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
  assert.equal(skip(tree, "next").disabled, true);
  assert.equal(handlers.get("nexttrack"), null);
  skip(tree, "prev").onClick();
  assert.equal(source(render()), "/api/stream?id=b&type=video");
  handlers.get("previoustrack")();
  assert.equal(source(render()), "/api/stream?id=a&type=video");
  handlers.get("nexttrack")();
  assert.equal(source(render()), "/api/stream?id=b&type=video");
  assert.deepEqual(navigations, []);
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
    react: hooks.react, "next/navigation": { usePathname: () => "/library" },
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
