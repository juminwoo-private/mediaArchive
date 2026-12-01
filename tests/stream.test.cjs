const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "media-stream-"));
  const filename = path.join(folder, "video.mp4");
  const bytes = Buffer.alloc(1024 * 1024, 7);
  fs.writeFileSync(filename, bytes);
  const handles = [];
  const load = modules({
    "node:fs/promises": {
      async open(file, flags) {
        const handle = await fsp.open(file, flags);
        const tracked = { closed: false };
        handles.push(tracked);
        return {
          read: (...args) => handle.read(...args),
          close: async () => {
            tracked.closed = true;
            return handle.close();
          },
        };
      },
    },
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ filePath: filename, title: "video" }) } } },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-files": { resolveMediaPath: value => value },
  });
  const { GET } = load("app/api/stream/route.ts");
  t.after(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return { GET, bytes, handles };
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
  const { GET, handles } = fixture(t);
  const response = await GET(new Request("http://local/api/stream?id=video"));
  await response.body.cancel();
  assert.ok(handles.every(h => h.closed));
});

test("재생 중 Range 요청을 반복 취소해도 파일 읽기가 종료된다", async t => {
  const { GET, handles } = fixture(t);
  for (let i = 0; i < 12; i++) {
    const response = await GET(new Request("http://local/api/stream?id=video", { headers: { Range: "bytes=0-" } }));
    const reader = response.body.getReader();
    assert.equal((await reader.read()).done, false);
    await reader.cancel();
    assert.equal(handles.at(-1).closed, true);
  }
});
