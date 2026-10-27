const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module"), ts = require("typescript");
const filename = path.join(__dirname, "../lib/player-audio.ts");
const mod = new Module(filename, module);
mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, filename);
const { playVideo } = mod.exports;
test("소리를 켠 자동 재생이 허용되면 음소거 해제 상태를 유지한다", async () => {
  const video = { muted: false, volume: .7, play: async () => {} };
  assert.equal(await playVideo(video), true); assert.equal(video.muted, false); assert.equal(video.volume, .7);
});
test("브라우저가 자동 재생을 거절해도 음소거를 다시 켜지 않고 재생 클릭을 안내한다", async () => {
  const error = new Error("Autoplay blocked"); error.name = "NotAllowedError";
  let calls = 0, notices = 0;
  const video = { muted: false, volume: .7, play: async () => { calls++; throw error; } };
  assert.equal(await playVideo(video, () => notices++), false);
  assert.equal(video.muted, false); assert.equal(video.volume, .7); assert.equal(calls, 1); assert.equal(notices, 1);
});
test("화질 변경 중 중단된 재생 요청과 사용자가 고른 음소거도 그대로 유지한다", async () => {
  const error = new Error("Source changed"); error.name = "AbortError";
  let notices = 0;
  const video = { muted: true, play: async () => { throw error; } };
  assert.equal(await playVideo(video, () => notices++), false); assert.equal(video.muted, true); assert.equal(notices, 0);
});
