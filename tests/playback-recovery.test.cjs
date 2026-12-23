const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

const { default: Recovery, fetchPlaybackAvailability, probePlaybackRecovery, probeWhenOnline } =
  modules({ "./PlaybackRecovery.module.css": {} })("components/PlaybackRecovery.tsx");

const available = { status: "available", canReconnect: false };
const unavailable = { status: "unavailable", canReconnect: false };
const missing = { status: "missing", originalUrl: "https://example.com/video", canReconnect: true };

test("NAS 공유 연결 실패와 실제 누락을 구분하고 재시도 시 연결 캐시를 갱신한다", async () => {
  let connected = false, present = false;
  const probes = [];
  const { playbackFileState } = modules({
    "@/lib/media-files": { resolveMediaPath: p => p },
    "@/lib/media-storage": { isFolderReachable: async (share, fresh) => { probes.push([share, fresh]); return connected; } },
    "@/lib/media-file-state": { networkShareRoot: () => "share", inspectFile: async () => ({ kind: "present" }) },
    "@/lib/allowed-paths": { inspectAllowedMediaPath: async () => async path => present ? { kind: "available", path } : { kind: "missing" } },
  })("lib/playback-file.ts");
  assert.equal(await playbackFileState(""), "link");
  assert.equal(await playbackFileState("file.mp4"), "unavailable");
  connected = true;
  assert.equal(await playbackFileState("file.mp4", true), "missing");
  present = true;
  assert.equal(await playbackFileState("file.mp4", true), "available");
  assert.deepEqual(probes, [["share", false], ["share", true], ["share", true]]);
});

test("비공개 미디어는 복구 요청으로 파일 상태나 원본 주소를 알 수 없다", async () => {
  const { GET } = modules({
    "@/lib/api-auth": { getSessionUser: async () => null, notFound: () => new Response(null, { status: 404 }) },
    "@/lib/prisma": { prisma: { media: { findFirst: async ({ where }) => {
      assert.equal(where.AND.AND[1].isHidden, false);
      return null;
    } } } },
    "@/lib/playback-file": { playbackFileState: () => assert.fail("접근하지 않아야 한다") },
  })("app/api/media/[id]/availability/route.ts");
  assert.equal((await GET(null, { params: Promise.resolve({ id: "hidden" }) })).status, 404);
});

test("끊긴 저장소를 최대 세 번 확인하고 연결된 경우에만 다시 불러온다", async () => {
  const delays = [];
  let probes = 0;
  const result = await probePlaybackRecovery(
    async () => ++probes === 3 ? available : unavailable,
    new AbortController().signal,
    status => assert.deepEqual(status, unavailable),
    async delay => { delays.push(delay); },
  );
  assert.deepEqual(result, { availability: available, shouldReload: true });
  assert.deepEqual(delays, [1000, 2500]);

  probes = 0;
  delays.length = 0;
  const disconnected = await probePlaybackRecovery(
    async () => { probes++; return unavailable; },
    new AbortController().signal,
    () => {},
    async delay => { delays.push(delay); },
  );
  assert.equal(probes, 4);
  assert.deepEqual(delays, [1000, 2500, 5000]);
  assert.equal(disconnected.availability, unavailable);
});

test("원본 접근 가능·경로 누락·조회 실패에는 자동 재시도를 걸지 않는다", async () => {
  for (const status of [available, missing, null]) {
    const result = await probePlaybackRecovery(
      async () => status,
      new AbortController().signal,
      () => assert.fail("재시도 안내가 없어야 한다"),
      () => assert.fail("재시도를 예약하면 안 된다"),
    );
    assert.deepEqual(result, { availability: status, shouldReload: false });
  }
});

test("다른 영상으로 넘어가면 진행 중인 확인과 대기 중인 다음 시도를 중단한다", async () => {
  const first = new AbortController();
  const checking = probePlaybackRecovery(
    async () => { first.abort(); return unavailable; },
    first.signal,
    () => assert.fail("취소한 조회는 화면을 수정하면 안 된다"),
  );
  assert.equal(await checking, null);

  const second = new AbortController();
  let attempts = 0;
  const retrying = probePlaybackRecovery(
    async () => { attempts++; return unavailable; },
    second.signal,
    () => queueMicrotask(() => second.abort()),
  );
  assert.equal(await retrying, null);
  assert.equal(attempts, 1);
});

test("영상 ID를 인코딩하고 현재 시도의 취소 신호를 조회에 전달한다", async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(global, "fetch", async () => ({ ok: true, json: async () => available }));
  assert.equal(await fetchPlaybackAvailability("movie/one", controller.signal), available);
  assert.deepEqual(fetch.mock.calls[0].arguments,
    ["/api/media/movie%2Fone/availability", { cache: "no-store", signal: controller.signal }]);
});

test("끊긴 저장소에는 재시도를, 파일이 없으면 권한에 맞는 다음 동작을 표시한다", () => {
  const render = (availability, onNext) => renderToStaticMarkup(createElement(Recovery, {
    state: { phase: "stopped", availability }, onRetry() {}, onNext,
  }));
  assert.match(render(unavailable), /다시 시도/);
  const lost = render(missing, () => {});
  assert.match(lost, /href="\/settings#media-reconnect"/);
  assert.match(lost, /href="https:\/\/example.com\/video"/);
  assert.match(lost, /다음 영상/);
  assert.doesNotMatch(lost, /다시 시도/);
  assert.doesNotMatch(render({ ...missing, canReconnect: false }), /media-reconnect|다음 영상/);
});

test("통신이 끊기면 포기하지 않고 연결될 때까지 기다렸다가 다시 불러온다", async () => {
  const answers = [null, null, null, available], reach = [false, false, true], waits = [];
  let offline = 0;
  const result = await probeWhenOnline(async () => answers.shift(), new AbortController().signal,
    () => assert.fail("저장소 끊김 안내가 아니다"), () => { offline++; }, async () => reach.shift(), async delay => { waits.push(delay); });
  assert.deepEqual(result, { availability: available, shouldReload: true });
  assert.equal(offline, 2);
  assert.deepEqual(waits, [3000, 3000, 3000]);
});

test("서버는 되는데 영상만 확인되지 않으면 한 번 더 보고 끝낸다", async () => {
  let probes = 0;
  const result = await probeWhenOnline(async () => { probes++; return null; }, new AbortController().signal,
    () => {}, () => assert.fail("끊김 안내가 없어야 한다"), async () => true, async () => {});
  assert.deepEqual(result, { availability: null, shouldReload: false });
  assert.equal(probes, 2);
});

test("연결을 기다리는 중 다른 영상으로 넘어가면 멈춘다", async () => {
  const controller = new AbortController();
  const result = await probeWhenOnline(async () => null, controller.signal, () => {}, () => queueMicrotask(() => controller.abort()), async () => false);
  assert.equal(result, null);
});
