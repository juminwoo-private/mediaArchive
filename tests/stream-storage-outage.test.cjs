const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path").win32;
const fs = require("node:fs");
const { modules } = require("./helpers.cjs");

const nas = "\\\\archive-test-nas\\share\\";
const root = path.join(nas, "videos");
const folder = path.join(root, "album");
const video = path.join(folder, "video.mp4");
const local = "C:\\archive-local";
const assets = [
  "type=video",
  "type=video&q=720",
  "type=thumb",
  "type=preview",
  "type=sub&lang=ko",
];
const absent = code => Promise.reject(Object.assign(new Error(code), { code }));
const pending = () => new Promise(() => {});

function fixture(options = {}) {
  const calls = { realpath: [], stat: [], readFile: [], readdir: [] };
  const fsPromises = {
    async realpath(target) {
      calls.realpath.push(target);
      if (target === root || target === local) return target;
      if (target === folder && !options.directoryFailure) return target;
      return options.realpath ? options.realpath(target) : target;
    },
    async stat(target) {
      calls.stat.push(target);
      if (target === nas && options.share) return options.share(target);
      return options.stat ? options.stat(target) : { isFile: () => true, isDirectory: () => target === nas, size: 3, mtimeMs: 1 };
    },
    async readFile(target) {
      calls.readFile.push(target);
      return options.readFile ? options.readFile(target) : Buffer.from("WEBVTT");
    },
    async readdir(target) {
      calls.readdir.push(target);
      return options.readdir ? options.readdir(target) : ["video.ko.vtt"];
    },
  };
  const fakeFs = { ...fs, promises: fsPromises };
  const load = modules({
    fs: fakeFs,
    "node:fs": fakeFs,
    path,
    "node:path": path,
    "@/lib/runtime-paths": { mediaDirectory: () => local, databasePath: () => null },
    "@/lib/prisma": { prisma: {
      settings: { findUnique: async () => ({ value: root }) },
      media: { findFirst: async () => ({
        id: "m1", title: "video", filePath: options.filePath ?? video,
        thumbnailPath: path.join(path.dirname(options.filePath ?? video), "video.jpg"),
        isHidden: false,
      }) },
    } },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}), trashMediaWhere: () => ({}) },
    "@/lib/imported-subtitles": { readImportedSubtitle: async () => options.importedSubtitle ?? null },
  });
  const { GET } = load("app/api/stream/route.ts");
  return {
    calls, load,
    request: query => GET(new Request(`http://local/api/stream?id=m1&${query}`)),
  };
}

async function assertResponses(mock, queries, status) {
  const results = await Promise.all(queries.map(mock.request));
  for (const result of results) {
    assert.equal(result.status, status, await result.text());
    if (status === 503) assert.equal(result.headers.get("Cache-Control"), "no-store");
  }
}

/** 응답 없는 NAS를 기다리는 한도(10초)를 가짜 시계로 넘긴다 */
async function skipTimeouts(t, work) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let done = false;
  const finished = work.finally(() => { done = true; });
  finished.catch(() => {});
  while (!done) {
    t.mock.timers.tick(1_000);
    await new Promise(resolve => setImmediate(resolve));
  }
  t.mock.timers.reset();
  return finished;
}

test("끊긴 NAS의 썸네일은 한 번만 기다리고, 그동안 영상은 매번 새로 확인한다", async t => {
  const mock = fixture({ realpath: pending });
  await skipTimeouts(t, assertResponses(mock, ["type=thumb"], 503));
  const checks = mock.calls.realpath.length;
  await assertResponses(mock, ["type=thumb", "type=thumb"], 503);
  assert.equal(mock.calls.realpath.length, checks);
  await skipTimeouts(t, assertResponses(mock, ["type=video"], 503));
  assert.ok(mock.calls.realpath.length > checks);
});

test("media-files loads without Prisma, while media-storage retains the timeout probe export", () => {
  const stubs = {};
  Object.defineProperty(stubs, "@/lib/prisma", { get() { throw new Error("Path handling must not initialize Prisma"); } });
  const load = modules(stubs);
  const files = load("lib/media-files.ts");
  assert.equal(typeof files.resolveMediaPath, "function");

  const storageLoad = modules({ "@/lib/prisma": { prisma: {} } });
  assert.equal(
    storageLoad("lib/media-storage.ts").probeFileSystem,
    storageLoad("lib/filesystem-probe.ts").probeFileSystem,
  );
});

test("realpath timeout returns temporary 503 for all streams, including discovered subtitle files", async t => {
  const mock = fixture({ realpath: pending });
  await skipTimeouts(t, assertResponses(mock, assets, 503));
  assert.equal(mock.calls.stat.length, 0);
  assert.equal(mock.calls.readFile.length, 0);
});

test("stat and buffered read timeouts return no-store 503", async t => {
  const stat = fixture({ stat: pending });
  const read = fixture({ readFile: pending });
  const readdir = fixture({ readdir: pending });
  await skipTimeouts(t, Promise.all([
    assertResponses(stat, assets.slice(0, 4), 503),
    assertResponses(read, ["type=preview", "type=sub&lang=ko"], 503),
    assertResponses(readdir, ["type=sub&lang=ko"], 503),
  ]));
});

test("missing files on a reachable share remain 404, but an unavailable share returns 503", async () => {
  const missing = fixture({ realpath: () => absent("ENOENT") });
  await assertResponses(missing, assets, 404);
  assert.ok(missing.calls.stat.every(target => target === nas));
  assert.ok(missing.calls.stat.length > 0);

  const disconnected = fixture({ realpath: () => absent("ENOENT"), share: () => absent("ENOENT"), directoryFailure: true });
  await assertResponses(disconnected, assets, 503);

  const forbidden = fixture({ realpath: () => absent("ENOENT"), share: () => absent("EACCES") });
  await assertResponses(forbidden, assets, 404);
});

test("a share that disappears after path validation remains a temporary failure", async () => {
  const disconnected = fixture({ stat: () => absent("ENOENT"), share: () => absent("ENOENT") });
  const disconnectedRead = fixture({ readFile: () => absent("ENOENT"), share: () => absent("ENOENT") });
  const disconnectedListing = fixture({ readdir: () => absent("ENOENT"), share: () => absent("ENOENT") });
  const connected = fixture({ stat: () => absent("ENOENT"), share: async () => ({ isDirectory: () => true }) });
  await Promise.all([
    assertResponses(disconnected, assets.slice(0, 4), 503),
    assertResponses(disconnectedRead, ["type=preview", "type=sub&lang=ko"], 503),
    assertResponses(disconnectedListing, ["type=sub&lang=ko"], 503),
    assertResponses(connected, assets.slice(0, 4), 404),
  ]);
});

test("permission errors, link escapes, and external storage paths stay 404", async () => {
  const forbidden = fixture({ realpath: () => absent("EACCES") });
  const escaping = fixture({ realpath: () => "C:\\outside\\secret.mp4" });
  const outside = fixture({ filePath: "\\\\other-nas\\private\\video.mp4", realpath: () => assert.fail("Unconfigured target should never be probed") });
  await Promise.all([
    assertResponses(forbidden, assets, 404),
    assertResponses(escaping, assets, 404),
    assertResponses(outside, assets, 404),
  ]);
  for (const mock of [forbidden, escaping, outside]) {
    assert.equal(mock.calls.stat.length, 0);
    assert.equal(mock.calls.readFile.length, 0);
  }

  const deniedAfterResolution = fixture({ stat: () => absent("EACCES"), readFile: () => absent("EACCES") });
  await assertResponses(deniedAfterResolution, assets, 404);
});

test("transient NAS errors return 503 and stored database subtitles require no network probe", async () => {
  const transient = fixture({ realpath: () => absent("EHOSTUNREACH") });
  await assertResponses(transient, assets, 503);

  const stored = fixture({ realpath: pending, importedSubtitle: "WEBVTT\n" });
  const result = await stored.request("type=sub&lang=und-import1");
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "WEBVTT\n");
  assert.deepEqual(stored.calls, { realpath: [], stat: [], readFile: [], readdir: [] });
});
