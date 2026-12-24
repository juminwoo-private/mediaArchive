const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

/** answers를 차례로 돌려주는 서버. 마지막 값은 계속 되풀이하고, null은 통신 끊김이다 */
function loadWith(t, answers) {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const server = { calls: 0 };
  global.fetch = async () => {
    const answer = answers[Math.min(server.calls++, answers.length - 1)];
    if (answer === null) throw new TypeError("Failed to fetch");
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  };
  return { server, ...modules()("lib/audio-copy-request.ts") };
}

/** 기다리는 시간을 흘려보내며 결과를 받는다 */
async function settle(t, promise) {
  let done = false;
  promise.finally(() => { done = true; });
  while (!done) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(1_000);
  }
  return promise;
}

test("소리 파일 요청이 잠깐 실패해도 영상으로 바꾸지 않고 다시 물어본다", async t => {
  const { server, waitForAudioCopy } = loadWith(t, [null, new Response("", { status: 502 }), { status: "unavailable", temporary: true }, { status: "ready" }]);
  let notices = 0;
  assert.equal(await settle(t, waitForAudioCopy("a", () => false, () => notices++)), true);
  assert.equal(server.calls, 4);
  assert.equal(notices, 1);
});

test("소리를 만들 수 없는 영상은 기다리지 않고 바로 영상으로 튼다", async t => {
  const { server, waitForAudioCopy } = loadWith(t, [{ status: "unavailable" }]);
  assert.equal(await waitForAudioCopy("a", () => false, () => assert.fail("기다리지 않아야 한다")), false);
  assert.equal(server.calls, 1);
});

test("끝까지 확인하지 못하면 소리 파일부터, 끝까지 만드는 중이면 영상으로 튼다", async t => {
  const offline = loadWith(t, [null]);
  assert.equal(await settle(t, offline.waitForAudioCopy("a", () => false, () => {})), true);
  t.mock.timers.reset();
  const slow = loadWith(t, [{ status: "pending" }]);
  assert.equal(await settle(t, slow.waitForAudioCopy("a", () => false, () => {})), false);
});

test("기다리는 동안 다른 영상으로 넘어가면 그만둔다", async t => {
  const { server, waitForAudioCopy } = loadWith(t, [null]);
  assert.equal(await settle(t, waitForAudioCopy("a", () => server.calls >= 2, () => {})), false);
  assert.equal(server.calls, 2);
});

test("NAS가 잠깐 응답하지 않은 것과 파일이 없는 것을 나눠 알려 준다", async () => {
  let file, state;
  const { POST } = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ id: "m1", filePath: "/media/x.mp4" }) } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "u1" }), unauthorized: () => new Response(null, { status: 401 }), notFound: () => new Response(null, { status: 404 }) },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-transcode": { requestAudioOnly: async () => "unavailable" },
    "@/lib/playback-file": { playbackFileState: async () => state },
    "@/lib/allowed-paths": { inspectAllowedMediaPath: async () => async () => file },
  })("app/api/media/[id]/low-quality/route.ts");
  const ask = async () => (await POST(new Request("http://local/?audio=1", { method: "POST" }), { params: Promise.resolve({ id: "m1" }) })).json();
  file = { kind: "unavailable", temporary: true };
  assert.deepEqual(await ask(), { status: "unavailable", temporary: true });
  file = { kind: "missing" };
  assert.deepEqual(await ask(), { status: "unavailable", missing: true });
  // 허용된 폴더 안이지만 파일이 지워졌거나, 파일은 있는데 소리 파일을 만들 수 없는 경우(음악 파일)
  file = { kind: "available", path: "/media/x.mp4" };
  state = "missing";
  assert.deepEqual(await ask(), { status: "unavailable", missing: true });
  state = "available";
  assert.deepEqual(await ask(), { status: "unavailable" });
});
