const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const bytes = size => Uint8Array.from({ length: size }, (_, i) => i % 251);

/** files = 곡별 소리 파일. respond가 응답을 돌려주면 그것을 대신 쓴다 */
function setup(t, files, respond = () => undefined) {
  const original = { fetch: global.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL, timeout: global.setTimeout };
  t.after(() => { global.fetch = original.fetch; URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; global.setTimeout = original.timeout; });
  // 다시 시도하기 전 기다림만 줄인다 (끊김 감시 15초는 그대로)
  global.setTimeout = (fn, ms, ...args) => original.timeout(fn, ms >= 15_000 ? ms : 1, ...args);
  const log = [], blobs = new Map(), revoked = [];
  URL.createObjectURL = blob => { const url = `blob:${blobs.size}`; blobs.set(url, blob); return url; };
  URL.revokeObjectURL = url => revoked.push(url);
  global.fetch = async (url, options = {}) => {
    if (url.includes("low-quality")) return Response.json(files[url.split("/")[3]] === null ? { status: "unavailable", missing: true } : { status: "ready" });
    const id = new URL(url, "http://local").searchParams.get("id"), range = options.headers?.Range;
    log.push(range ? `${id} ${range}` : id);
    const custom = respond(id, range, log.length);
    if (custom) return custom;
    const from = range ? Number(/\d+/.exec(range)[0]) : 0, file = files[id];
    return new Response(file.slice(from), { status: range ? 206 : 200, headers: { "content-length": String(file.length - from), ...(range && { "content-range": `bytes ${from}-${file.length - 1}/${file.length}` }) } });
  };
  const { createAudioPreloader } = modules()("lib/audio-preload.ts");
  const missing = [];
  return { preloader: createAudioPreloader(id => missing.push(id)), missing, log, revoked, read: async url => new Uint8Array(await blobs.get(url).arrayBuffer()) };
}

/** 앞부분만 보내고 끊기는 응답 */
const cut = (file, size) => new Response(new ReadableStream({
  start(controller) { controller.enqueue(file.slice(0, size)); setImmediate(() => controller.error(new TypeError("network error"))); },
}), { headers: { "content-length": String(file.length) } });

test("듣는 곡을 다 받은 뒤 다음 곡을 받고, 지난 곡은 버린다", async t => {
  const files = { a: bytes(500), b: bytes(700), c: bytes(300) };
  const { preloader, log, revoked, read } = setup(t, files);
  preloader.keep(["a", "b"]);
  const [a, b] = [await preloader.loaded("a"), await preloader.loaded("b")];
  assert.deepEqual(log, ["a", "b"]);
  assert.deepEqual(await read(b), files.b);
  assert.equal(preloader.isReady("b"), true);
  preloader.keep(["b", "c"]);
  assert.deepEqual(revoked, [a]);
  assert.equal(preloader.urlOf("a"), undefined);
  assert.equal(preloader.urlOf("b"), b);
  assert.ok(await preloader.loaded("c"));
  assert.deepEqual(log, ["a", "b", "c"]);
});

test("받다가 끊기면 받은 데부터 이어 받는다", async t => {
  const files = { a: bytes(1000) };
  const { preloader, log, read } = setup(t, files, (id, range, count) => {
    if (count === 1) return cut(files.a, 400);
    if (count === 2) throw new TypeError("Failed to fetch");
    if (count === 3) return new Response("", { status: 503 });
  });
  preloader.keep(["a"]);
  assert.deepEqual(await read(await preloader.loaded("a")), files.a);
  assert.deepEqual(log, ["a", "a bytes=400-", "a bytes=400-", "a bytes=400-"]);
});

test("이어 받는 사이 파일이 바뀌면 처음부터 다시 받는다", async t => {
  const old = bytes(1000), files = { a: bytes(600) };
  const { preloader, log, read } = setup(t, files, (id, range, count) => count === 1 ? cut(old, 400) : undefined);
  preloader.keep(["a"]);
  assert.deepEqual(await read(await preloader.loaded("a")), files.a);
  assert.deepEqual(log, ["a", "a bytes=400-", "a"]);
});

test("너무 큰 소리 파일은 받지 않고 바로 다음 곡을 받는다", async t => {
  const { preloader, log } = setup(t, { b: bytes(100) }, id => id === "a" ? new Response("x", { headers: { "content-length": String(40 * 1024 * 1024) } }) : undefined);
  preloader.keep(["a", "b"]);
  assert.ok(await preloader.loaded("b"));
  assert.equal(await preloader.loaded("a"), undefined);
  assert.deepEqual(log, ["a", "b"]);
});

test("파일이 없는 영상은 알려 주고 그다음 곡을 받는다", async t => {
  const { preloader, missing, log } = setup(t, { a: bytes(100), gone: null, b: bytes(100) });
  preloader.keep(["a", "gone", "b"]);
  assert.ok(await preloader.loaded("b"));
  assert.deepEqual(missing, ["gone"]);
  assert.deepEqual(log, ["a", "b"]);
});
