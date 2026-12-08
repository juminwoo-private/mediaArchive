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
