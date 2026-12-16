const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToString } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

const { PersonHero, artToneRef } = modules({
  "@/lib/frame-hue": { frameHue: image => image.hue },
})("components/ArtTone.tsx");

test("인물 헤더는 서버에서 배경색 없이 렌더링하고 마운트 후 캐시된 사진 색을 적용한다", () => {
  const markup = renderToString(React.createElement(PersonHero, null, "인물"));
  assert.match(markup, /class="person-hero"/);
  assert.doesNotMatch(markup, /style=|--art-tone/);
  const zone = fakeZone({ complete: true, naturalWidth: 100, hue: 0 });
  const cleanup = artToneRef(zone);
  assert.equal(zone.color, "hsl(0 68% 55%)");
  cleanup();
  assert.equal(zone.color, undefined);
});

function fakeZone(image) {
  const zone = {
    querySelector: () => image,
    style: {
      setProperty: (_, value) => { zone.color = value; },
      removeProperty: () => { delete zone.color; },
    },
    addEventListener: (_, fn) => { zone.load = fn; },
    removeEventListener: (_, fn) => { if (zone.load === fn) delete zone.load; },
  };
  return zone;
}

test("늦게 로드되는 첫 사진만 반영하고 영역 해제 시 수신을 중단한다", t => {
  class Photo { naturalWidth = 100; hue = 210; }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "HTMLImageElement");
  Object.defineProperty(globalThis, "HTMLImageElement", { value: Photo, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "HTMLImageElement", previous);
    else delete globalThis.HTMLImageElement;
  });
  const photo = new Photo();
  const zone = fakeZone(photo);
  const cleanup = artToneRef(zone);
  zone.load({ target: new Photo() });
  assert.equal(zone.color, undefined);
  zone.load({ target: photo });
  assert.equal(zone.color, "hsl(210 68% 55%)");
  cleanup();
  assert.equal(zone.load, undefined);
});
