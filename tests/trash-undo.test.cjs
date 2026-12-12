const assert = require("node:assert/strict");
const test = require("node:test");
const { modules } = require("./helpers.cjs");

test("one undo restores exactly the deleted entries and refreshes the current page", async t => {
  const notices = [];
  let refreshed = 0;
  const load = modules({
    "next/navigation": { useRouter: () => ({ refresh: () => refreshed++ }) },
    "@/components/Toast": { useToast: () => (...args) => notices.push(args) },
  });
  const { useTrashUndo } = load("lib/use-trash-undo.ts");
  const items = Array.from({ length: 51 }, (_, index) => ({ id: String(index), deletedAt: "2026-12-12T00:00:00.000Z" }));
  const request = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/library/trash");
    assert.equal(init.method, "POST");
    return Response.json({ success: true, restored: JSON.parse(init.body).items.length });
  });
  useTrashUndo()("삭제했습니다.", items);
  const action = notices[0][2];
  assert.equal(action.label, "실행 취소");
  await Promise.all([action.run(), action.run()]);
  assert.deepEqual(request.mock.calls.flatMap(({ arguments: [, init] }) => JSON.parse(init.body).items), items);
  assert.equal(request.mock.callCount(), 2);
  assert.equal(refreshed, 1);
  assert.deepEqual(notices.at(-1), ["51개 영상을 복원했습니다.", "success"]);
});
