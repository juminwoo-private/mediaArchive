const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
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
    assert.deepEqual(sanitize(pref), pref);
    const { theme, vars } = boot(pref);
    assert.equal(theme, value);
    assert.equal(vars["--primary-rgb"], "0, 51, 255");
  }
  assert.equal(boot({ themeMode: "unknown" }).theme, DEFAULT_THEME.themeMode);
});

function light(rgb) {
  return rgb.map(n => n / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
test("accent text remains readable across the new palettes", () => {
  for (const [themeMode, surface] of Object.entries({ press: [255,218,69], blueprint: [30,60,91], jazz: [38,66,59], pixel: [255,171,191], arcade: [46,48,88] })) {
    for (const accentHex of [...ACCENTS.map(pair => pair[1]), "#000000", "#ffffff"]) {
      const { vars } = boot({ themeMode, accentHex });
      const a = light(surface);
      const b = light(vars["--primary-text"].match(/\d+/g).map(Number));
      assert.ok((Math.max(a,b) + .05) / (Math.min(a,b) + .05) >= 4.5, themeMode + accentHex);
    }
  }
});
