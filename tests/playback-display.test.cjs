const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { modules } = require("./helpers.cjs");

function controls({ pipActive = false, pipSupported = true } = {}) {
  const calls = [];
  const Tools = modules({
    react: { ...React, useState: () => [null, () => {}], useEffect() {} },
    "@/app/providers": { useSession: () => null },
    "@/components/Toast": { useToast: () => text => calls.push(text) },
    "@/components/PersistentPlayer": {
      usePlayerDisplay: () => ({ pipActive, enterFullscreen: () => { calls.push("fullscreen"); return true; } }),
      usePlayerPip: () => () => { calls.push("pip"); return pipSupported; },
      useMinimizePlayer: () => () => calls.push("mini"),
    },
  })("components/PlaybackTopTools.tsx").default;
  const buttons = React.Children.toArray(Tools({ mediaId: "clip" }).props.children)
    .filter(child => child.type === "button").map(child => child.props);
  return { calls, buttons };
}

test("모바일 화면 버튼은 팝업, 최소화, 전체화면을 각각 실행한다", () => {
  const { buttons, calls } = controls();
  assert.deepEqual(buttons.map(button => button.children[1]), ["팝업", "최소화", "전체화면"]);
  buttons.forEach(button => button.onClick());
  assert.deepEqual(calls, ["pip", "mini", "fullscreen"]);
});

test("팝업을 지원하지 않으면 작은 창으로 전환하고 이유를 알린다", () => {
  const { buttons, calls } = controls({ pipSupported: false });
  buttons[0].onClick();
  assert.deepEqual(calls.slice(0, 2), ["pip", "mini"]);
  assert.match(calls[2], /작은 창/);
});

test("팝업 재생 중에는 활성 상태를 표시하고 전체화면 전환을 안내한다", () => {
  const { buttons, calls } = controls({ pipActive: true });
  assert.equal(buttons[0]["aria-pressed"], true);
  buttons[2].onClick();
  assert.equal(calls.length, 1);
  assert.match(calls[0], /팝업을 닫은 뒤/);
});
