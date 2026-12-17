const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve));
};

const summary = (active = 0) => ({ active, paused: false, storageProblem: null, summary: true });
const full = (jobs = [], active = 0) => ({ jobs, active, paused: false, storageProblem: null, storage: null });

function pollingHarness(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  global.document = Object.assign(new EventTarget(), { hidden: false });
  const requests = [];
  const subscriptions = [];
  t.mock.method(global, "fetch", url => new Promise((resolve, reject) => {
    requests.push({ url, respond: data => resolve(Response.json(data)), resolve, reject });
  }));
  const store = modules({
    react: {
      useCallback: fn => fn,
      useSyncExternalStore(subscribe, getSnapshot) {
        const unsubscribe = subscribe(() => {});
        subscriptions.push({ unsubscribe, getSnapshot });
        return getSnapshot();
      },
    },
  })("lib/use-downloads.ts");
  t.after(() => {
    subscriptions.forEach(({ unsubscribe }) => unsubscribe());
    delete global.document;
  });
  return {
    ...store,
    requests,
    subscribe(mode) {
      store.useDownloads(true, false, mode);
      return subscriptions.at(-1).getSnapshot;
    },
    tick: async ms => { t.mock.timers.tick(ms); await flush(); },
  };
}

test("요약 조회 도중 상세 구독을 시작하면 상세 데이터가 도착할 때까지 loaded=false를 유지한다", async t => {
  const { requests, subscribe } = pollingHarness(t);
  const summarySnapshot = subscribe("summary");
  const fullSnapshot = subscribe("full");
  const anotherFullSnapshot = subscribe("full");
  assert.deepEqual(requests.map(r => r.url), ["/api/downloads?summary=1"]);

  requests[0].respond(summary());
  await flush();
  assert.equal(summarySnapshot().loaded, true);
  assert.equal(fullSnapshot().loaded, false);
  assert.equal(anotherFullSnapshot().loaded, false);
  assert.deepEqual(requests.map(r => r.url), ["/api/downloads?summary=1", "/api/downloads"]);

  const jobs = [{ id: "finished", status: "DONE" }];
  requests[1].respond(full(jobs));
  await flush();
  assert.equal(fullSnapshot().loaded, true);
  assert.deepEqual(fullSnapshot().jobs, jobs);
  assert.strictEqual(anotherFullSnapshot(), fullSnapshot());
});

test("명시적 새로고침은 요약 조회 실패 후에도 중복 없이 상세 요청 완료까지 기다린다", async t => {
  const { subscribe, requests, refreshDownloads } = pollingHarness(t);
  const summarySnapshot = subscribe("summary");
  let finished = false;
  const refreshed = refreshDownloads();
  assert.strictEqual(refreshDownloads(), refreshed);
  void refreshed.then(() => { finished = true; });

  requests[0].reject(new Error("network failure"));
  await flush();
  assert.deepEqual(requests.map(r => r.url), ["/api/downloads?summary=1", "/api/downloads"]);
  assert.equal(finished, false);
  assert.equal(summarySnapshot().loaded, false);
  requests[1].respond(full([{ id: "new-job", status: "QUEUED" }], 1));
  await refreshed;
  assert.equal(finished, true);
  assert.equal(summarySnapshot().jobs[0].id, "new-job");
});

test("요약 조회가 HTTP 오류를 반환해도 먼저 요청된 상세 구독을 처리한다", async t => {
  const { requests, subscribe } = pollingHarness(t);
  subscribe("summary");
  const fullSnapshot = subscribe("full");
  requests[0].resolve(new Response(null, { status: 503 }));
  await flush();
  assert.equal(fullSnapshot().loaded, false);
  assert.deepEqual(requests.map(r => r.url), ["/api/downloads?summary=1", "/api/downloads"]);
  requests[1].respond(full());
  await flush();
  assert.equal(fullSnapshot().loaded, true);
});

test("유휴 상태에서 저장소 경고와 복구를 주기적으로 확인하고 숨겨진 탭은 폴링하지 않는다", async t => {
  const { requests, subscribe, tick } = pollingHarness(t);
  const snapshot = subscribe("summary");
  const WorkCenter = modules({
    react: { useCallback: fn => fn, useState: initial => [initial, () => {}] },
    "next/dynamic": () => () => null,
    "@/lib/use-downloads": { useDownloads: snapshot },
    "./Icon": () => null,
  })("components/WorkCenter.tsx").default;
  const warningLabel = () => WorkCenter({}).props.children[0].props["aria-label"];
  const offline = { network: true, reachable: false, disk: null, lowSpace: false };
  const healthy = { network: true, reachable: true, disk: null, lowSpace: false };

  requests[0].respond(summary());
  await flush();
  assert.equal(snapshot().storage, null);
  await tick(15_000);
  assert.equal(requests[1].url, "/api/downloads?summary=1&storage=1");
  requests[1].respond({ ...summary(), storage: offline });
  await flush();
  assert.deepEqual(snapshot().storage, offline);
  assert.equal(warningLabel(), "작업 센터 · 저장소 연결 끊김");

  await tick(30_000);
  assert.equal(requests[2].url, "/api/downloads?summary=1");
  requests[2].respond(summary());
  await flush();
  assert.deepEqual(snapshot().storage, offline);
  assert.equal(warningLabel(), "작업 센터 · 저장소 연결 끊김");

  await tick(29_999);
  assert.equal(requests.length, 3);
  await tick(1);
  assert.equal(requests[3].url, "/api/downloads?summary=1&storage=1");
  requests[3].respond({ ...summary(), storage: healthy });
  await flush();
  assert.deepEqual(snapshot().storage, healthy);
  assert.equal(warningLabel(), "작업 센터");

  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await tick(180_000);
  assert.equal(requests.length, 4);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests[4].url, "/api/downloads?summary=1&storage=1");
  requests[4].respond({ ...summary(), storage: offline });
  await flush();
  assert.deepEqual(snapshot().storage, offline);
});

test("저장소를 포함한 요약 API도 최근 완료 작업 목록은 조회하지 않는다", async () => {
  let storageCalls = 0;
  let queries = 0;
  let directoryCalls = 0;
  const storage = { network: true, reachable: true, disk: null, lowSpace: false };
  const { GET } = modules({
    "@/lib/prisma": {
      prisma: {
        media: { findMany: async () => [] },
        downloadJob: { findMany: async ({ select }) => {
          queries++;
          assert.deepEqual(select, { status: true });
          return [];
        } },
        $transaction: () => assert.fail("요약은 상세 작업을 읽으면 안 됩니다"),
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "u1", role: "ADMIN" }), unauthorized: () => new Response(null, { status: 401 }) },
    "@/lib/download-queue": { isQueuePaused: () => false, kickQueue() {}, queueStorageProblem: () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-storage": {
      downloadDirectory: async () => { directoryCalls++; return "dir"; },
      getDownloadStorageStatus: async () => { storageCalls++; return storage; },
    },
  })("app/api/downloads/route.ts");
  const normal = await GET(new Request("http://local/api/downloads?summary=1"));
  assert.deepEqual(await normal.json(), summary());
  assert.equal(directoryCalls, 0);
  assert.equal(storageCalls, 0);
  const withStorage = await GET(new Request("http://local/api/downloads?summary=1&storage=1"));
  assert.deepEqual(await withStorage.json(), { ...summary(), storage });
  assert.equal(directoryCalls, 1);
  assert.equal(storageCalls, 1);
  assert.equal(queries, 2);
});
