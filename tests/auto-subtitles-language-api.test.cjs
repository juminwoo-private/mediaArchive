const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("자막 번역 API는 허용된 원문 언어만 전달하고 로그인 및 수정 권한을 확인한다", async () => {
  let user = { id: "owner" }, allowed = true;
  const calls = [];
  const route = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ id: "video", filePath: "video.mp4" }) } } },
    "@/lib/api-auth": {
      getSessionUser: async () => user, canEditMedia: () => allowed,
      unauthorized: () => Response.json({ error: "login" }, { status: 401 }),
      forbidden: () => Response.json({ error: "forbidden" }, { status: 403 }),
      notFound: () => Response.json({ error: "not found" }, { status: 404 }),
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/auto-subtitles": { requestAutoSubtitles: (...args) => { calls.push(args); return "queued"; } },
  })("app/api/media/[id]/auto-subtitles/route.ts");
  const post = body => route.POST(new Request("http://local/api/media/video/auto-subtitles", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: "video" }) });

  user = null;
  assert.equal((await post({ sourceLanguage: "ja" })).status, 401);
  user = { id: "owner" }; allowed = false;
  assert.equal((await post({ sourceLanguage: "ja" })).status, 403);
  allowed = true;
  for (const sourceLanguage of ["ko", "ja --bad", "", null, 3, ["ja"]]) {
    assert.equal((await post({ sourceLanguage })).status, 400);
  }
  assert.equal(calls.length, 0);
  for (const sourceLanguage of ["auto", "ja", "en", "zh"]) {
    assert.equal((await post({ startSec: 42, sourceLanguage })).status, 200);
    assert.deepEqual(calls.at(-1).slice(1), [42, undefined, sourceLanguage]);
  }
  assert.equal((await post({ startSec: 0 })).status, 200);
  assert.equal(calls.at(-1)[3], undefined);
});
