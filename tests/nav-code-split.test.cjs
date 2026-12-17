const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { modules } = require("./helpers.cjs");

function componentHooks() {
  const slots = [];
  let index = 0;
  let effects = [];
  const react = {
    ...React,
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: fn => effects.push(fn),
    useLayoutEffect: fn => effects.push(fn),
    useId: () => `test-${index++}`,
    useRef(initial) {
      const pos = index++;
      return (slots[pos] ??= { current: initial });
    },
    useState(initial) {
      const pos = index++;
      if (!(pos in slots)) slots[pos] = typeof initial === "function" ? initial() : initial;
      return [slots[pos], value => {
        slots[pos] = typeof value === "function" ? value(slots[pos]) : value;
      }];
    },
  };
  return {
    react,
    render(Component, props = {}) {
      index = 0;
      effects = [];
      return Component(props);
    },
    runEffects() {
      const cleanups = [];
      for (const fn of effects) {
        const cleanup = fn();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      }
      return () => cleanups.forEach(c => c());
    },
  };
}

function findElements(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, pred, out);
    return out;
  }
  if (node.props) {
    if (pred(node)) out.push(node);
    findElements(node.props.children, pred, out);
  }
  return out;
}

test("CommandPalette는 초기 렌더 시 다이얼로그 청크를 불러오지 않고 Ctrl+K / '/' 단축키와 클릭으로 열린다", t => {
  const hooks = componentHooks();
  let dynamicLoads = 0;
  const FakeDialog = () => React.createElement("dialog", { "data-dialog": "command" });
  const keyListeners = new Set();
  global.document = {
    activeElement: null,
    body: {},
    querySelector: () => null,
    addEventListener: (_type, fn) => keyListeners.add(fn),
    removeEventListener: (_type, fn) => keyListeners.delete(fn),
  };
  t.after(() => { delete global.document; });

  const CommandPalette = modules({
    react: hooks.react,
    "next/dynamic": loader => {
      assert.equal(typeof loader, "function");
      return function LazyWrapper(props) {
        dynamicLoads += 1;
        return React.createElement(FakeDialog, props);
      };
    },
    "next/navigation": { usePathname: () => "/" },
    "@/components/Icon": () => null,
  })("components/CommandPalette.tsx").default;

  let tree = hooks.render(CommandPalette, { loggedIn: true, admin: true, secretMode: false });
  assert.equal(dynamicLoads, 0);
  assert.equal(findElements(tree, el => el.type === FakeDialog).length, 0);
  const trigger = findElements(tree, el => el.type === "button" && el.props.className === "command-trigger")[0];
  assert.ok(trigger);

  const cleanup = hooks.runEffects();

  // .library-search 입력창 내부의 '/' 는 팔레트를 열지 않아야 한다
  const fakeLibraryInput = {
    isContentEditable: false,
    closest: sel => (sel === ".library-search" ? {} : null),
  };
  Object.setPrototypeOf(fakeLibraryInput, (global.HTMLInputElement = function HTMLInputElement() {}).prototype);
  global.HTMLElement = function HTMLElement() {};
  t.after(() => { delete global.HTMLInputElement; delete global.HTMLElement; });

  for (const fn of keyListeners) {
    fn({ key: "/", ctrlKey: false, metaKey: false, altKey: false, isComposing: false, defaultPrevented: false, repeat: false, target: fakeLibraryInput, preventDefault() {} });
  }
  tree = hooks.render(CommandPalette, { loggedIn: true, admin: true, secretMode: false });
  assert.equal(findElements(tree, el => el.props?.onClose).length, 0);

  // Ctrl+K 입력 시 다이얼로그가 마운트된다
  let prevented = false;
  for (const fn of keyListeners) {
    fn({ key: "k", ctrlKey: true, metaKey: false, altKey: false, isComposing: false, defaultPrevented: false, repeat: false, target: {}, preventDefault() { prevented = true; } });
  }
  assert.equal(prevented, true);
  tree = hooks.render(CommandPalette, { loggedIn: true, admin: true, secretMode: false });
  const dialogs = findElements(tree, el => typeof el.type === "function" && el.type.name === "LazyWrapper");
  assert.equal(dialogs.length, 1);
  cleanup();
});

test("WorkCenter는 초기 렌더 시 summary 배지만 표시하고 클릭 시 WorkCenterDialog를 연다", () => {
  const hooks = componentHooks();
  let refreshed = 0;
  const modesSeen = [];
  const WorkCenter = modules({
    react: hooks.react,
    "next/dynamic": () => function LazyWorkCenter(props) {
      return React.createElement("div", { "data-work-dialog": "open", ...props });
    },
    "@/lib/use-downloads": {
      useDownloads: (_enabled, _defer, mode) => {
        modesSeen.push(mode);
        return { active: 3, storage: null };
      },
      refreshDownloads: async () => { refreshed += 1; },
    },
    "@/components/Icon": () => null,
  })("components/WorkCenter.tsx").default;

  let tree = hooks.render(WorkCenter, { deferDownloads: true });
  assert.deepEqual(modesSeen, ["summary"]);
  assert.equal(findElements(tree, el => el.props?.["data-work-dialog"] === "open").length, 0);
  const trigger = findElements(tree, el => el.type === "button")[0];
  assert.match(trigger.props["aria-label"], /진행 중 3개/);

  trigger.props.onClick();
  assert.equal(refreshed, 1);
  tree = hooks.render(WorkCenter, { deferDownloads: true });
  assert.equal(findElements(tree, el => el.props?.onClose).length, 1);
});

test("ThemeQuickSwitch는 초기 렌더 시 팝오버를 마운트하지 않고 클릭으로 열고 닫는다", () => {
  const hooks = componentHooks();
  const ThemeQuickSwitch = modules({
    react: hooks.react,
    "next/dynamic": () => function LazyThemePopover(props) {
      return React.createElement("div", { "data-theme-popover": "open", ...props });
    },
    "@/lib/ui-theme": { THEMES: [{ value: "cream", short: "크림" }] },
    "@/lib/use-ui-theme": { useUiTheme: () => ({ theme: { themeMode: "cream", accentHex: "#c96442" }, update: () => {} }) },
  })("components/ThemeQuickSwitch.tsx").default;

  let tree = hooks.render(ThemeQuickSwitch);
  assert.equal(findElements(tree, el => el.props?.onClose).length, 0);
  const trigger = findElements(tree, el => el.type === "button")[0];
  assert.equal(trigger.props["aria-expanded"], false);

  trigger.props.onClick();
  tree = hooks.render(ThemeQuickSwitch);
  assert.equal(findElements(tree, el => el.props?.onClose).length, 1);

  findElements(tree, el => el.type === "button")[0].props.onClick();
  tree = hooks.render(ThemeQuickSwitch);
  assert.equal(findElements(tree, el => el.props?.onClose).length, 0);
});
