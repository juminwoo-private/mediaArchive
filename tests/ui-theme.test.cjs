const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { modules } = require("./helpers.cjs");
const { THEMES, ACCENTS, DEFAULT_THEME, sanitize, themeBootScript } = modules()("lib/ui-theme.ts");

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
  for (const [themeMode, surface] of Object.entries({ press: [255,218,69], blueprint: [30,60,91], jazz: [38,66,59], pixel: [255,171,191], arcade: [46,48,88], inlay: [36,50,68], sea: [203,240,255], christmas: [218,230,218], seollal: [230,222,203], pokemon: [255,218,69], quest: [59,52,89] })) {
    for (const accentHex of [...ACCENTS.map(pair => pair[1]), "#000000", "#ffffff"]) {
      const { vars } = boot({ themeMode, accentHex });
      const a = light(surface);
      const b = light(vars["--primary-text"].match(/\d+/g).map(Number));
      assert.ok((Math.max(a,b) + .05) / (Math.min(a,b) + .05) >= 4.5, themeMode + accentHex);
    }
  }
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
