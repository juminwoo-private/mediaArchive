const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

function fakeDocument() {
  const scripts = [];
  return {
    scripts,
    head: { appendChild: el => scripts.push(el) },
    querySelector: () => null,
    createElement: () => ({ src: "", async: false, onerror: null, remove() {} }),
  };
}

test("화면 속 화면 창에는 유튜브 API를 그 창 문서에 따로 불러오고, 본 창의 불러오기와 섞지 않는다", async t => {
  const prev = { window: globalThis.window, document: globalThis.document };
  t.after(() => Object.assign(globalThis, prev));
  const mainDoc = fakeDocument();
  globalThis.window = { YT: undefined, setTimeout, clearTimeout };
  globalThis.document = mainDoc;
  const pipDoc = fakeDocument();
  const pipWin = { YT: undefined, document: pipDoc };

  const yt = modules({})("lib/youtube-iframe-api.ts");
  yt._resetYouTubeIframeApiLoaderForTest();

  const pipLoad = yt.loadYouTubeIframeApi(500, pipWin);
  assert.equal(pipDoc.scripts.length, 1);
  assert.equal(mainDoc.scripts.length, 0);

  // 본 창 불러오기는 따로 (창 쪽 불러오기를 같이 쓰지 않음)
  const mainLoad = yt.loadYouTubeIframeApi(500);
  assert.equal(mainDoc.scripts.length, 1);

  const pipYt = { Player: function PipPlayer() {} };
  pipWin.YT = pipYt;
  pipWin.onYouTubeIframeAPIReady();
  assert.equal(await pipLoad, pipYt);

  const mainYt = { Player: function MainPlayer() {} };
  globalThis.window.YT = mainYt;
  globalThis.window.onYouTubeIframeAPIReady();
  assert.equal(await mainLoad, mainYt);

  // 이미 불러온 창은 다시 넣지 않는다
  assert.equal(await yt.loadYouTubeIframeApi(500, pipWin), pipYt);
  assert.equal(pipDoc.scripts.length, 1);
});

test("doc-pip 세션 보관/인계는 유튜브 세션을 유지하고 로컬 인계·만료 시 정리한다", t => {
  const prev = { window: globalThis.window };
  t.after(() => Object.assign(globalThis, prev));
  let scheduled = null;
  let cleared = 0;
  globalThis.window = {
    setTimeout(fn, ms) {
      scheduled = { fn, ms };
      return 101;
    },
    clearTimeout() {
      cleared++;
      scheduled = null;
    },
  };
  const docPip = modules({})("lib/doc-pip.ts");

  let destroyed = 0;
  let bodyCleared = 0;
  let closed = 0;
  const win = {
    closed: false,
    document: { body: { replaceChildren() { bodyCleared++; } } },
    close() { closed++; this.closed = true; },
  };
  const session = { kind: "youtube", data: { id: "s1" }, destroy() { destroyed++; } };

  docPip.parkPipWindow(win, session);
  assert.equal(scheduled.ms, 15_000);
  assert.equal(bodyCleared, 0);
  const entry = docPip.takeParkedPipEntry();
  assert.equal(entry.win, win);
  assert.equal(entry.session, session);
  assert.equal(cleared, 1);
  assert.equal(destroyed, 0);

  // 로컬 <video> 전환 시(takeParkedPipWindow)에는 기존 세션을 파괴하고 body를 비운다
  docPip.parkPipWindow(win, session);
  const localWin = docPip.takeParkedPipWindow();
  assert.equal(localWin, win);
  assert.equal(destroyed, 1);
  assert.equal(bodyCleared, 1);

  // 시간 만료 시에는 세션을 파괴하고 창을 닫는다
  docPip.parkPipWindow(win, session);
  scheduled.fn();
  assert.equal(destroyed, 2);
  assert.equal(closed, 1);
});

test("유튜브 문서 화면 속 화면은 순차 재생 끝에서 즉시 이동하고 다음 영상에서 기존 PiP 플레이어를 재사용한다", async t => {
  const React = require("react");
  for (const name of ["window", "document", "navigator"]) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    t.after(() => {
      if (previous) Object.defineProperty(global, name, previous);
      else delete global[name];
    });
  }

  function makeHooks() {
    const slots = [];
    const depsChanged = (prev, next) =>
      !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));
    let index = 0;
    let effects = [];
    let layouts = [];
    const effectRecords = new Map();
    const recordEffect = (queue, fn, deps) => {
      const slot = index++;
      const prev = effectRecords.get(slot);
      if (!prev || depsChanged(prev.deps, deps)) {
        queue.push({ slot, fn, deps });
      }
    };
    const flush = queue => {
      for (const item of queue) {
        const prev = effectRecords.get(item.slot);
        if (typeof prev?.cleanup === "function") prev.cleanup();
        const cleanup = item.fn();
        effectRecords.set(item.slot, { deps: item.deps, cleanup });
      }
    };
    return {
      react: {
        ...React,
        useCallback(fn, deps) {
          const position = index++;
          const prev = slots[position];
          if (prev && !depsChanged(prev.deps, deps)) return prev.value;
          slots[position] = { deps, value: fn };
          return fn;
        },
        useMemo(fn, deps) {
          const position = index++;
          const prev = slots[position];
          if (prev && !depsChanged(prev.deps, deps)) return prev.value;
          const value = fn();
          slots[position] = { deps, value };
          return value;
        },
        useEffect: (fn, deps) => recordEffect(effects, fn, deps),
        useLayoutEffect: (fn, deps) => recordEffect(layouts, fn, deps),
        useId: () => `test-${index++}`,
        useSyncExternalStore: (_sub, getSnapshot) => getSnapshot(),
        useRef(initial) {
          const position = index++;
          return slots[position] ??= { current: initial };
        },
        useState(initial) {
          const position = index++;
          if (!(position in slots)) {
            const value = typeof initial === "function" ? initial() : initial;
            const setter = next => {
              slots[position].value = typeof next === "function" ? next(slots[position].value) : next;
            };
            slots[position] = { value, setter };
          }
          return [slots[position].value, slots[position].setter];
        },
      },
      render(component, props) {
        index = 0;
        effects = [];
        layouts = [];
        return component(props);
      },
      commit() {
        flush(layouts);
        flush(effects);
      },
      unmount() {
        for (const rec of effectRecords.values()) {
          if (typeof rec.cleanup === "function") rec.cleanup();
        }
        effectRecords.clear();
      },
    };
  }
  function findElements(tree, predicate) {
    if (Array.isArray(tree)) return tree.flatMap(child => findElements(child, predicate));
    if (!React.isValidElement(tree)) return [];
    return [...(predicate(tree) ? [tree] : []), ...findElements(tree.props.children, predicate)];
  }

  const navigations = [];
  const mainDoc = Object.assign(new EventTarget(), {
    title: "Media Archive",
    visibilityState: "visible",
    styleSheets: [],
    head: { querySelector: () => null, appendChild() {} },
    createElement: () => ({}),
    querySelector: () => null,
  });
  const createdPlayers = [];
  class FakeYTPlayer {
    constructor(_host, init) {
      this.init = init;
      this.loadCalls = [];
      this.playCalls = 0;
      this.pauseCalls = 0;
      this.destroyed = false;
      createdPlayers.push(this);
    }
    getDuration() { return 120; }
    getCurrentTime() { return 42; }
    seekTo() {}
    playVideo() { this.playCalls++; }
    pauseVideo() { this.pauseCalls++; }
    loadVideoById(arg) { this.loadCalls.push(arg); }
    cueVideoById() {}
    destroy() { this.destroyed = true; }
  }
  const fakeYT = { Player: FakeYTPlayer, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 } };

  const frameListeners = new Map();
  const pipFrameWin = { YT: fakeYT, document: { createElement: () => ({}), body: { replaceChildren() {} } } };
  const pipFrame = {
    className: "",
    allow: "",
    src: "",
    contentWindow: pipFrameWin,
    addEventListener(type, fn) { frameListeners.set(type, fn); },
  };
  const pipLayer = { className: "" };
  const pipDoc = {
    title: "",
    body: { className: "", children: [], replaceChildren(...nodes) { this.children = nodes; } },
    createElement(tag) {
      if (tag === "iframe") return pipFrame;
      if (tag === "div") return pipLayer;
      return {};
    },
  };
  const pipWin = Object.assign(new EventTarget(), { document: pipDoc, closed: false, close() { this.closed = true; } });
  const trackedTimeouts = new Set();
  const trackedIntervals = new Set();
  t.after(() => {
    for (const id of trackedTimeouts) clearTimeout(id);
    for (const id of trackedIntervals) clearInterval(id);
  });
  const mainWin = Object.assign(new EventTarget(), {
    location: { href: "https://media.example.ts.net/play/first", hash: "" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => "[]", setItem() {} },
    isSecureContext: true,
    scrollTo() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    setTimeout: (fn, ms, ...args) => { const id = setTimeout(fn, ms, ...args); trackedTimeouts.add(id); return id; },
    clearTimeout: id => { trackedTimeouts.delete(id); clearTimeout(id); },
    setInterval: (fn, ms, ...args) => { const id = setInterval(fn, ms, ...args); trackedIntervals.add(id); return id; },
    clearInterval: id => { trackedIntervals.delete(id); clearInterval(id); },
    documentPictureInPicture: { requestWindow: async () => pipWin, window: null },
  });
  Object.defineProperty(global, "window", { configurable: true, value: mainWin });
  Object.defineProperty(global, "document", { configurable: true, value: mainDoc });
  Object.defineProperty(global, "navigator", { configurable: true, value: { sendBeacon: () => true } });

  const sharedDocPip = modules({})("lib/doc-pip.ts");
  const sharedStubs = baseHooks => ({
    react: baseHooks.react,
    "./ExternalMediaPlayer.module.css": {},
    "next/navigation": { useRouter: () => ({ push: href => navigations.push(href) }) },
    "@/lib/doc-pip": sharedDocPip,
    "@/components/ReactionBar": { ReactionBar: () => null, ReactionOverlay: () => null, useMediaReactions: () => ({ floating: [], buckets: [] }) },
    "@/components/Toast": { useToast: () => () => {} },
    "@/components/usePlayerGestures": { usePlayerGestures: () => {} },
    "@/components/PlayerCinema": { AmbientLevelSelect: () => null, useAmbientLevel: () => "off" },
    "@/components/MobilePlaybackControls": { MobilePlayerSheet: () => null },
    "@/lib/youtube-iframe-api": { clearYouTubeCaptions: () => {}, loadYouTubeIframeApi: async () => fakeYT },
    "react-dom": { createPortal: (content, layer) => React.createElement("div", { layer }, content) },
    ...Object.fromEntries([
      "Icon", "PlaybackTabs", "FocusModeButton", "SleepTimerControl", "SceneBar",
      "ChapterList", "SegmentMarkers", "LyricsPanel", "ShareSceneButton", "UpgradeToLocalButton",
    ].map(name => [`@/components/${name}`, () => null])),
  });

  // 1) 첫 번째 유튜브 영상에서 문서 PiP를 열고 순차 재생으로 끝낸다
  const hooks1 = makeHooks();
  t.after(() => hooks1.unmount());
  const Player1 = modules(sharedStubs(hooks1))("components/ExternalMediaPlayer.tsx").default;
  const props1 = {
    mediaId: "first",
    title: "첫 영상",
    playback: { kind: "youtube", videoId: "yt-1", sourceUrl: "https://youtu.be/yt-1" },
    next: { href: "/play/second", title: "둘째 영상" },
  };
  let tree1 = hooks1.render(Player1, props1);
  findElements(tree1, el => el.props["aria-label"] === "첫 영상 YouTube 플레이어")[0].props.ref.current = { replaceChildren() {} };
  hooks1.commit();
  await new Promise(resolve => setImmediate(resolve));

  const mainPlayer1 = createdPlayers[0];
  mainPlayer1.init.events.onStateChange({ data: 1, target: mainPlayer1 });
  tree1 = hooks1.render(Player1, props1);
  hooks1.commit();
  const pipBtn = findElements(tree1, el => el.type === "button" && el.props.title === "화면 속 화면 (I)")[0];
  pipBtn.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  frameListeners.get("load")();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(createdPlayers.length, 2);
  const pipPlayer = createdPlayers[1];
  assert.equal(pipPlayer.init.playerVars.autoplay, 1);
  pipPlayer.init.events.onReady({ target: pipPlayer });
  pipPlayer.init.events.onStateChange({ data: 1, target: pipPlayer });

  // PiP 상태에서 ENDED 발생 시 5초 카운트다운 없이 즉시 다음 영상으로 이동
  pipPlayer.init.events.onStateChange({ data: 0, target: pipPlayer });
  assert.deepEqual(navigations, ["/play/second?autoplay=1"]);

  // 첫 번째 컴포넌트 언마운트 시 PiP 플레이어는 파괴하지 않고 보관함
  hooks1.unmount();
  assert.equal(pipPlayer.destroyed, false);
  assert.equal(mainPlayer1.destroyed, true);

  // 2) 다음 유튜브 영상 마운트 시 새 PiP 플레이어를 만들지 않고 loadVideoById로 즉시 이어 재생
  const hooks2 = makeHooks();
  t.after(() => hooks2.unmount());
  const Player2 = modules(sharedStubs(hooks2))("components/ExternalMediaPlayer.tsx").default;
  const props2 = {
    mediaId: "second",
    title: "둘째 영상",
    playback: { kind: "youtube", videoId: "yt-2", sourceUrl: "https://youtu.be/yt-2" },
    autoPlay: true,
    next: { href: "/play/third", title: "셋째 영상" },
  };
  const tree2 = hooks2.render(Player2, props2);
  findElements(tree2, el => el.props["aria-label"] === "둘째 영상 YouTube 플레이어")[0].props.ref.current = { replaceChildren() {} };
  hooks2.commit();
  await new Promise(resolve => setImmediate(resolve));

  // 새로 만들어진 것은 숨겨진 본 화면 플레이어(autoplay=0) 1개뿐이고, PiP 창은 기존 플레이어를 재사용함
  assert.equal(createdPlayers.length, 3);
  assert.equal(createdPlayers[2].init.playerVars.autoplay, 0);
  assert.deepEqual(pipPlayer.loadCalls, [{ videoId: "yt-2", startSeconds: 0 }]);

  // 다음 영상(셋째 영상)도 동일하게 PiP 플레이어에서 바로 이어지는지 확인
  pipPlayer.init.events.onStateChange({ data: 1, target: pipPlayer });
  pipPlayer.init.events.onStateChange({ data: 0, target: pipPlayer });
  assert.deepEqual(navigations, ["/play/second?autoplay=1", "/play/third?autoplay=1"]);
  hooks2.unmount();
});
