/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner loads the TypeScript route through CommonJS. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "media-stream-"));
  const filename = path.join(folder, "video.mp4");
  const bytes = Buffer.alloc(1024 * 1024, 7);
  fs.writeFileSync(filename, bytes);
  const streams = [];
  const source = path.resolve(__dirname, "../app/api/stream/route.ts");
  const stubs = {
    fs: {
      ...fs,
      createReadStream(file, options) {
        const stream = fs.createReadStream(file, { ...options, highWaterMark: 1024 });
        streams.push(stream);
        return stream;
      },
    },
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ filePath: filename, title: "video" }) } } },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-files": { resolveMediaPath: value => value },
  };
  const mod = new Module(source, module);
  mod.paths = module.paths;
  mod.require = name => Object.hasOwn(stubs, name) ? stubs[name] : require(name);
  mod._compile(ts.transpileModule(fs.readFileSync(source, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, source);
  t.after(async () => {
    await Promise.all(streams.map(stream => new Promise(resolve => {
      if (stream.closed) return resolve();
      stream.once("close", resolve);
      stream.destroy();
    })));
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return { GET: mod.exports.GET, bytes, streams };
}

test("전체 파일 응답은 크기와 내용을 유지한다", async t => {
  const { GET, bytes } = fixture(t);
  const response = await GET(new Request("http://local/api/stream?id=video"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Length"), String(bytes.length));
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
});

test("Range 응답은 요청한 바이트만 전달한다", async t => {
  const { GET, bytes } = fixture(t);
  const response = await GET(new Request("http://local/api/stream?id=video", { headers: { Range: "bytes=12-3456" } }));
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Range"), `bytes 12-3456/${bytes.length}`);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(12, 3457));
});

test("첫 데이터를 받기 전에 취소해도 파일 읽기가 종료된다", async t => {
  const { GET, streams } = fixture(t);
  const response = await GET(new Request("http://local/api/stream?id=video"));
  await response.body.cancel();
  assert.equal(streams[0].destroyed, true);
});

test("재생 중 Range 요청을 반복 취소해도 파일 읽기가 종료된다", async t => {
  const { GET, streams } = fixture(t);
  for (let i = 0; i < 12; i++) {
    const response = await GET(new Request("http://local/api/stream?id=video", { headers: { Range: "bytes=0-" } }));
    const reader = response.body.getReader();
    assert.equal((await reader.read()).done, false);
    await reader.cancel();
    assert.equal(streams.at(-1).destroyed, true);
  }
});
