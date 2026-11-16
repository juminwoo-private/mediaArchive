const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

test("video stream preserves byte ranges and repeated cancellations release file handles", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-stream-cancel-"));
  const filename = path.join(root, "video.mp4");
  fs.writeFileSync(filename, Buffer.alloc(1024 * 1024, 7));
  const { fileResponseStream } = modules()("lib/file-response-stream.ts");
  try {
    assert.equal((await new Response(fileResponseStream(filename, 2, 5)).arrayBuffer()).byteLength, 4);
    assert.equal((await new Response(fileResponseStream(filename)).arrayBuffer()).byteLength, 1024 * 1024);
    for (let i = 0; i < 100; i++) {
      const reader = fileResponseStream(filename).getReader();
      const reading = reader.read();
      await reader.cancel();
      await reading;
    }
  } finally {
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("cancellation while opening a file closes the late handle without emitting a chunk", async () => {
  let opened, closed = 0;
  const { fileResponseStream } = modules({ "node:fs/promises": { open: () => new Promise(resolve => { opened = resolve; }) } })("lib/file-response-stream.ts");
  const reader = fileResponseStream("video").getReader();
  const reading = reader.read();
  await new Promise(resolve => setImmediate(resolve));
  const cancellation = reader.cancel();
  opened({ close: async () => { closed++; }, read: () => { throw new Error("read after cancellation"); } });
  await cancellation;
  assert.deepEqual(await reading, { done: true, value: undefined });
  assert.equal(closed, 1);
});

test("redownload progress and completion after client cancellation do not write to a closed response", async () => {
  let progress, finish, replacements = 0;
  const route = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ sourceUrl: "https://example.com/video" }) } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "owner" }), canEditMedia: () => true },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/downloader": { downloadMedia: (_url, _quality, options) => { progress = options.onProgress; return new Promise(resolve => { finish = resolve; }); } },
    "@/lib/media-db": { replaceMediaFile: async () => { replacements++; return {}; } },
  })("app/api/media/[id]/redownload/route.ts");
  const response = await route.POST(new Request("http://local", { method: "POST", body: JSON.stringify({}) }), { params: Promise.resolve({ id: "video" }) });
  const reader = response.body.getReader();
  const cancelled = reader.cancel();
  progress(0.5);
  finish({});
  await cancelled;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(replacements, 1);
});

test("a read completing after cancellation cannot enqueue into the closed controller", async () => {
  let completeRead, closed = 0;
  const { fileResponseStream } = modules({ "node:fs/promises": { open: async () => ({
    read: () => new Promise(resolve => { completeRead = resolve; }),
    close: async () => { closed++; },
  }) } })("lib/file-response-stream.ts");
  const reader = fileResponseStream("video").getReader();
  const reading = reader.read();
  await new Promise(resolve => setImmediate(resolve));
  await reader.cancel();
  completeRead({ bytesRead: 10 });
  assert.deepEqual(await reading, { done: true, value: undefined });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, 1);
});
