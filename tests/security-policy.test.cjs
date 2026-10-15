const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

test("설정은 관리자만 변경하고 알 수 없는 키·드라이브 전체 경로를 거절한다", async () => {
  let user = null, writes = [];
  const load = modules({ "@/lib/prisma": { prisma: { settings: { findMany: async () => [], upsert: async args => writes.push(args) } } }, "@/lib/api-auth": { getSessionUser: async () => user, forbidden: () => Response.json({}, { status: 403 }) } });
  const api = load("app/api/settings/route.ts");
  const request = body => new Request("http://local/api/settings", { method: "POST", body: JSON.stringify(body) });
  assert.equal((await api.POST(request({ DOWNLOAD_PATH: "" }))).status, 403);
  user = { role: "USER" }; assert.equal((await api.GET()).status, 403);
  user = { role: "ADMIN" };
  assert.equal((await api.POST(request({ arbitrary: "value" }))).status, 400);
  assert.equal((await api.POST(request({ DOWNLOAD_PATH: path.parse(process.cwd()).root }))).status, 400);
  assert.equal((await api.POST(request({ REGISTRATION_OPEN: "true" }))).status, 200);
  assert.equal(writes.length, 1);
});

test("파일 선택은 허용 폴더 안의 미디어만 허용하며 상위 경로와 비미디어를 차단한다", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-allowed-"));
  const allowed = path.join(folder, "media"); fs.mkdirSync(allowed);
  fs.writeFileSync(path.join(allowed, "test.mp4"), "video"); fs.writeFileSync(path.join(allowed, "secret.env"), "test"); fs.writeFileSync(path.join(folder, "outside.mp4"), "video");
  const load = modules({ "@/lib/prisma": { prisma: { settings: { findUnique: async () => ({ value: allowed }) } } } });
  try {
    const core = load("lib/allowed-paths.ts");
    assert.equal(await core.validateMediaFilePath(path.join(allowed, "test.mp4")), null);
    assert.match(await core.validateMediaFilePath(path.join(folder, "outside.mp4")), /미디어 폴더/);
    assert.match(await core.validateMediaFilePath(path.join(allowed, "secret.env")), /파일 형식/);
    assert.equal(await core.isAllowedMediaPath(folder), false);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("로그인 제한은 아이디 표기 차이로 우회할 수 없고 성공·시간 경과 후 회복한다", () => {
  const policy = modules({ "@/lib/prisma": { prisma: {} } })("lib/auth-policy.ts");
  for (let i = 0; i < 10; i++) assert.equal(policy.consumeLoginAttempt("TestUser", 1000), 0);
  assert.ok(policy.consumeLoginAttempt("testuser", 1001) > 0);
  policy.clearLoginAttempts("TESTUSER");
  assert.equal(policy.consumeLoginAttempt("TestUser", 1002), 0);
  assert.equal(policy.consumeLoginAttempt("TestUser", 1_000_000), 0);
});
