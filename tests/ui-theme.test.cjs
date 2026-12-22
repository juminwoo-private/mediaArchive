const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { modules } = require("./helpers.cjs");
const { THEMES, ACCENTS, DEFAULT_THEME, sanitize, themeBootScript } = modules()("lib/ui-theme.ts");

test("the root loading shell and home feed share compact header spacing", () => {
  let pathname = "/";
  const load = modules({ "next/navigation": { usePathname: () => pathname } });
  const { default: Loading } = load("app/loading.tsx");
  const { default: LibraryLoading } = load("app/library/loading.tsx");
  const render = loader => {
    const element = loader();
    return element.type(element.props).props;
  };
  assert.equal(render(Loading)["data-home-loading"], true);
  pathname = "/discover";
  assert.equal(render(Loading)["data-home-loading"], undefined);
  assert.equal(render(LibraryLoading)["data-home-loading"], undefined);

  const compact = fs.readFileSync(path.join(__dirname, "../app/compact-home.css"), "utf8");
  assert.equal(compact.match(/body:has\(#main > \.discovery-home:is\(\[data-home-feed\], \[data-home-loading\]\)\)/g)?.length, 4);
  const globals = fs.readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");
  assert.match(globals, /#main > :not\(\.discovery-home\[data-home-feed\]\)\s*\{\s*animation: page-enter/);
});

test("home artwork reveals during idle or by the fallback timer and cancels work on navigation", () => {
  const ts = require("typescript");
  const source = fs.readFileSync(path.join(__dirname, "../components/HomeArtwork.tsx"), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  for (const trigger of ["idle", "timeout", "unmount"]) {
    const scheduled = new Map();
    let state;
    let cleanup;
    let effect;
    const exports = {};
    const imports = {
      react: {
        useEffect: run => { effect = run; },
        useState: initial => [state ?? initial, next => { state = next; }],
      },
      "react/jsx-runtime": { jsx: (element, props) => ({ element, props }) },
    };
    const window = {
      setTimeout: callback => { scheduled.set("timeout", callback); return "timeout"; },
      clearTimeout: id => scheduled.delete(id),
      requestIdleCallback: trigger === "timeout" ? undefined : callback => { scheduled.set("idle", callback); return "idle"; },
      cancelIdleCallback: id => scheduled.delete(id),
    };
    new Function("exports", "require", "window", outputText)(exports, name => imports[name], window);
    assert.deepEqual(exports.default(), { element: "span", props: { hidden: true, "data-home-artwork-pending": "" } });
    assert.equal(scheduled.size, 0);
    cleanup = effect();
    if (trigger !== "unmount") {
      scheduled.get(trigger)();
      assert.equal(exports.default(), null);
    }
    cleanup();
    assert.equal(scheduled.size, 0);
  }
});

function boot(value) {
  const vars = {};
  const documentElement = { dataset: {}, style: { setProperty: (key, v) => { vars[key] = v; } } };
  vm.runInNewContext(themeBootScript(), {
    document: { documentElement }, localStorage: { getItem: () => JSON.stringify(value) },
  });
  return { theme: documentElement.dataset.theme, vars };
}

test("all saved themes boot before hydration and preserve custom settings", () => {
  for (const { value } of THEMES) {
    const pref = { themeMode: value, customBrandTitle: "내 음반장", accentHex: "#0033ff" };
    assert.deepEqual(sanitize(pref), { ...pref, autoAccent: false });
    const { theme, vars } = boot(pref);
    assert.equal(theme, value);
    assert.equal(vars["--primary-rgb"], "0, 51, 255");
  }
  assert.equal(boot({ themeMode: "unknown" }).theme, DEFAULT_THEME.themeMode);
});

test("테마 기본 강조색은 전환을 따르고 직접 지정한 체리는 유지된다", () => {
  assert.equal(boot({ themeMode: "christmas" }).vars["--primary-rgb"], "179, 38, 64");
  assert.equal(boot({ themeMode: "seollal" }).vars["--primary-rgb"], "174, 56, 44");
  assert.equal(boot({ themeMode: "pokemon" }).vars["--primary-rgb"], "36, 83, 183");
  assert.equal(boot({ themeMode: "quest" }).vars["--primary-rgb"], "255, 210, 119");
  assert.equal(boot({ themeMode: "dragonball" }).vars["--primary-rgb"], "237, 87, 13");
  assert.equal(boot({ themeMode: "chiikawa" }).vars["--primary-rgb"], "215, 83, 122");
  for (const [themeMode, rgb] of Object.entries({
    cinema: "255, 184, 77", y2k: "91, 98, 214", press: "216, 64, 31", blueprint: "111, 216, 255",
    jazz: "230, 187, 102", pixel: "201, 52, 127", arcade: "255, 206, 100",
  })) assert.equal(boot({ themeMode }).vars["--primary-rgb"], rgb, themeMode);
  const inlay = sanitize({ ...DEFAULT_THEME, themeMode: "inlay" });
  const sea = sanitize({ ...inlay, themeMode: "sea" });
  assert.equal(boot(inlay).vars["--primary-rgb"], "139, 237, 216");
  assert.equal(boot(sea).vars["--primary-rgb"], "0, 100, 188");
  assert.equal(sanitize({ ...sea, themeMode: "cream" }).accentHex, DEFAULT_THEME.accentHex);
  assert.equal(boot({ ...sea, accentHex: "#e03a62", autoAccent: false }).vars["--primary-rgb"], "224, 58, 98");
});

test("초기 표시와 전환에서 현재 테마 한 장만 추가하고 크림으로 돌아오면 해제한다", () => {
  const styles = new Set();
  let inserts = 0;
  const document = {
    documentElement: { dataset: {}, style: { setProperty() {} } },
    createElement: tag => {
      assert.equal(tag, "link");
      return { dataset: {}, setAttribute() {}, remove() { styles.delete(this); } };
    },
    head: {
      querySelector: () => [...styles][0],
      append(link) { styles.add(link); inserts++; },
    },
  };
  const script = themeBootScript();
  const change = (themeMode, accentHex) => vm.runInNewContext(script, {
    document, localStorage: { getItem: () => JSON.stringify({ themeMode, accentHex }) },
  });
  for (const { value } of THEMES) {
    change(value);
    const count = inserts;
    change(value, "#338899");
    assert.equal(inserts, count, "강조색만 바꾸면 스타일시트를 다시 요청하지 않는다");
    assert.equal(styles.size, value === "cream" ? 0 : 1);
    if (value === "cream") continue;
    const [link] = styles;
    assert.equal(link.href, "/themes/" + value + ".css");
    assert.equal(link.rel, "stylesheet");
    const css = fs.readFileSync(path.join(__dirname, "../public", link.href), "utf8");
    assert.ok(css.includes('[data-theme="' + value + '"]'));
    assert.equal(css.match(/{/g).length, css.match(/}/g).length);
  }
  change("cream");
  change("../test");
  assert.equal(styles.size, 0);
  assert.equal(inserts, THEMES.length - 1);
});

function light(rgb) {
  return rgb.map(n => n / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
test("accent text remains readable across the new palettes", () => {
  for (const [themeMode, surface] of Object.entries({ press: [255,218,69], blueprint: [30,60,91], jazz: [38,66,59], pixel: [255,171,191], arcade: [46,48,88], inlay: [36,50,68], sea: [203,240,255], christmas: [218,230,218], seollal: [230,222,203], pokemon: [255,218,69], quest: [59,52,89], dragonball: [186,225,249], chiikawa: [255,219,231] })) {
    for (const accentHex of [...ACCENTS.map(pair => pair[1]), "#000000", "#ffffff"]) {
      const { vars } = boot({ themeMode, accentHex });
      const a = light(surface);
      const b = light(vars["--primary-text"].match(/\d+/g).map(Number));
      assert.ok((Math.max(a,b) + .05) / (Math.min(a,b) + .05) >= 4.5, themeMode + accentHex);
    }
  }
});

test("강조색 버튼의 글자는 모든 테마에서 읽히고, 어두운 테마의 밝은 강조색은 탁해지지 않는다", () => {
  const rgb = value => value.match(/\d+/g).map(Number);
  for (const { value: themeMode } of THEMES) {
    for (const accentHex of [undefined, ...ACCENTS.map(pair => pair[1]), "#000000", "#ffffff", "#ffe600"]) {
      const { vars } = boot(accentHex ? { themeMode, accentHex, autoAccent: false } : { themeMode });
      const ink = light(rgb(vars["--primary-ink"]));
      for (const name of ["--primary", "--primary-strong", "--primary-hover"]) {
        const fill = light(rgb(vars[name]));
        assert.ok((Math.max(ink, fill) + .05) / (Math.min(ink, fill) + .05) >= 4.5, `${themeMode} ${accentHex} ${name}`);
      }
    }
  }
  assert.equal(boot({ themeMode: "cinema" }).vars["--primary"], "rgb(255, 184, 77)");
  assert.equal(boot({ themeMode: "cinema" }).vars["--primary-ink"], "rgb(23, 22, 31)");
  assert.equal(boot({ themeMode: "cream" }).vars["--primary-ink"], "rgb(255, 255, 255)");
});

test("테마 파일을 받기 전에도 창 바탕이 투명해지지 않도록 공통 규칙의 테마 변수에는 대신 쓸 값이 있다", () => {
  const css = fs.readFileSync(path.join(__dirname, "../app/ui-theme.css"), "utf8");
  assert.doesNotMatch(css, /var\(--(archive-trim|hero-paper|frame-paper|scene-line|active-paper|active-ink)\)/);
});

test("테마 미리보기와 장식은 모두 로컬 SVG 파일을 가리키고 렌더링된다", async () => {
  const sharp = require("sharp");
  const assets = new Set();
  for (const { value, preview } of THEMES) {
    const file = value === "cream" ? "../app/ui-theme.css" : "../public/themes/" + value + ".css";
    const source = fs.readFileSync(path.join(__dirname, file), "utf8") + "\n" + preview;
    for (const [, url] of source.matchAll(/url\(["']?(\/themes\/[^"')]+\.svg)["']?\)/g)) assets.add(url);
    if (value !== "pokemon") {
      assert.ok(source.includes(`--archive-mark: url("/themes/${value}-mark.svg")`), value);
      for (const token of ["--archive-trim", "--time-paper", "--time-ink"]) {
        assert.ok(source.includes(token + ":"), value + " " + token);
      }
    }
  }
  for (const url of assets) {
    const { data, info } = await sharp(path.join(__dirname, "../public", url))
      .resize(48, 48, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(data.some((byte, index) => index % info.channels === info.channels - 1 && byte > 0), url);
  }
});

test("보관함 탐색 등 /discover 하위 경로는 #main 직속 자식에 놓이지 않아 홈 전용 헤더 축소 규칙을 타지 않는다", () => {
  const DiscoverTabsStub = function DiscoverTabsStub() { return null; };
  const { default: DiscoverLayout } = modules({
    "@/components/DiscoverTabs": DiscoverTabsStub,
  })("app/discover/layout.tsx");
  const child = { $$typeof: Symbol.for("react.transitional.element"), type: "div", key: null, props: { className: "library-page discovery-home", "data-home-feed": true } };
  const layoutEl = DiscoverLayout({ children: child });
  assert.equal(layoutEl.type, "div");
  assert.equal(layoutEl.props.className, "discover-layout");
  assert.ok(Array.isArray(layoutEl.props.children));
  assert.equal(layoutEl.props.children[0].type, DiscoverTabsStub);
  assert.equal(layoutEl.props.children[1], child);

  let pathname = "/discover/archive";
  const { default: Loading } = modules({ "next/navigation": { usePathname: () => pathname } })("app/loading.tsx");
  const loadingEl = Loading();
  assert.equal(loadingEl.type(loadingEl.props).props["data-home-loading"], undefined);
});

test("치이카와·드래곤볼 테마의 보조 버튼 배경 규칙이 즐겨찾기 버튼(.fav-btn)을 덮어쓰지 않는다", () => {
  for (const theme of ["chiikawa", "dragonball"]) {
    const css = fs.readFileSync(path.join(__dirname, `../public/themes/${theme}.css`), "utf8");
    assert.match(css, new RegExp(`\\[data-theme="${theme}"\\] \\.btn-secondary:not\\(:disabled,\\[aria-pressed=true\\],\\.fav-btn\\)`));
  }
});
