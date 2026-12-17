// Run after npm run package. Copy outside the project so missing modules cannot
// fall back to the development node_modules, as they did before deployment.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");

test("portable package runs registration and sessions without source dependencies", { timeout: 90000 }, async () => {
  const packageDir = path.resolve(__dirname, "../dist/MediaServer");
  assert.ok(fs.existsSync(path.join(packageDir, "server.js")), "Run npm run package first");
  const tempRoot = fs.realpathSync(os.tmpdir());
  const isolatedDir = fs.mkdtempSync(path.join(tempRoot, "media-server-portable-"));
  let server;
  let serverClosed;
  let logs = "";
  try {
    fs.cpSync(packageDir, isolatedDir, { recursive: true });
    assert.equal(fs.existsSync(path.join(isolatedDir, "local-voice-studio")), false);
    assert.equal(fs.existsSync(path.join(isolatedDir, "dist")), false);
    assert.ok(fs.existsSync(path.join(isolatedDir, "public/deploy-manual.html")));
    assert.ok(fs.existsSync(path.join(isolatedDir, "node_modules/next/dist/compiled/next-server/app-route-turbo.runtime.prod.js")));
    if (process.platform === "win32" && process.arch === "x64") {
      const native = path.join(isolatedDir, "node_modules/@img/sharp-win32-x64/lib");
      assert.ok(fs.existsSync(native), "Portable package is missing the Windows x64 sharp runtime");
      const files = fs.readdirSync(native);
      assert.ok(files.includes("sharp-win32-x64.node"), "Portable package is missing sharp-win32-x64.node");
      assert.ok(files.some(file => /^libvips-\d+\.dll$/i.test(file)), "Portable package is missing libvips DLL");
      assert.ok(files.some(file => /^libvips-cpp-.+\.dll$/i.test(file)), "Portable package is missing libvips-cpp DLL");
    }
    try {
      execFileSync(process.execPath, ["-e", `
        const sharp = require('sharp');
        sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
          .webp().toBuffer().catch(error => { console.error(error); process.exitCode = 1; });
      `], { cwd: isolatedDir, env: { ...process.env, NODE_PATH: "" }, timeout: 15000, windowsHide: true });
    } catch (error) {
      assert.fail(`Portable package could not load sharp and encode a WebP: ${error.stderr?.toString() || error.message}`);
    }
    const listener = net.createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise(resolve => listener.close(resolve));
    server = spawn(process.execPath, ["server.js"], {
      cwd: isolatedDir,
      env: {
        ...process.env,
        NODE_ENV: "production",
        NODE_PATH: "",
        HOSTNAME: "127.0.0.1",
        PORT: String(port),
        DATABASE_URL: `file:${path.join(isolatedDir, "prisma/dev.db").replaceAll("\\", "/")}`,
        MEDIA_ARCHIVE_DATA_DIR: path.join(isolatedDir, "prisma"),
        MEDIA_ARCHIVE_MEDIA_DIR: path.join(isolatedDir, "public/media"),
        JWT_SECRET: "isolated-portable-test-key",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    serverClosed = once(server, "close");
    const collect = data => { logs = (logs + data.toString()).slice(-16000); };
    server.stdout.on("data", collect);
    server.stderr.on("data", collect);
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      assert.equal(server.exitCode, null, logs);
      try {
        const response = await fetch(`${base}/register`, { signal: AbortSignal.timeout(1000) });
        assert.equal(response.status, 200, logs);
        ready = true;
        break;
      } catch (error) {
        if (error.code === "ERR_ASSERTION") throw error;
        await delay(200);
      }
    }
    assert.ok(ready, `Server did not start: ${logs}`);
    async function request(route, body, cookie) {
      const response = await fetch(base + route, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10000),
      });
      const text = await response.text();
      assert.match(response.headers.get("content-type") || "", /application\/json/, `HTTP ${response.status}: ${text.slice(0,240)}\n${logs}`);
      return { response, data: JSON.parse(text) };
    }
    const anonymous = await request("/api/auth/session");
    assert.equal(anonymous.response.status, 200);
    assert.equal(anonymous.data.session, null);
    const credentials = { username: "portable_test_admin", password: "portable-test-password" };
    const registered = await request("/api/auth/register", credentials);
    assert.equal(registered.response.status, 200, JSON.stringify(registered.data));
    assert.equal(registered.data.user.role, "ADMIN", "Distribution database must be empty");
    assert.match(registered.response.headers.get("set-cookie") || "", /HttpOnly/i);
    const cookie = registered.response.headers.getSetCookie().find(value => value.startsWith("session=")).split(";")[0];
    const session = await request("/api/auth/session", null, cookie);
    assert.equal(session.response.status, 200);
    assert.equal(session.data.session.username, credentials.username);
    const home = await fetch(base, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10000) });
    assert.equal(home.status, 200);
    assert.match(await home.text(), /보관함 탐색|영상 둘러보기/);
    const archive = await fetch(base + "/discover/archive", { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10000) });
    assert.equal(archive.status, 200);
    assert.match(await archive.text(), /보관함 탐색/);
    // 공통 CSS와 분리한 테마도 배포판의 공개 경로에서 직접 제공돼야 한다.
    const themeDir = path.join(__dirname, "../public/themes");
    for (const file of fs.readdirSync(themeDir).filter(name => name.endsWith(".css"))) {
      const css = await fetch(base + "/themes/" + file, { signal: AbortSignal.timeout(10000) });
      assert.equal(css.status, 200, file);
      assert.match(css.headers.get("content-type") || "", /text\/css/);
      assert.equal(await css.text(), fs.readFileSync(path.join(themeDir, file), "utf8"), file);
    }
    // 독립 배포판의 생성된 Prisma 모델·검색 색인·수정 트리거까지 실제 HTTP로 검사한다.
    execFileSync(process.execPath, ["-e", `
      const { PrismaClient } = require('@prisma/client');
      const db = new PrismaClient();
      (async () => { try {
        const user = await db.user.findFirst({ where: { role: 'ADMIN' } });
        await db.media.create({ data: { id: 'portable-index-fixture', title: 'CAF\\u00c9 portable-unicode-match', type: 'VIDEO', filePath: '/media/fixture.mp4', userId: user.id } });
      } finally { await db.$disconnect(); } })().catch(error => { console.error(error.message); process.exitCode = 1; });
    `], { cwd: isolatedDir, env: { ...process.env, DATABASE_URL: `file:${path.join(isolatedDir, "prisma/dev.db").replaceAll("\\", "/")}` }, timeout: 15000, windowsHide: true });
    const search = async q => {
      const response = await fetch(`${base}/library?q=${encodeURIComponent(q)}`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10000) });
      const html = await response.text();
      assert.equal(response.status, 200, html.slice(0, 500) + "\n" + logs);
      return html;
    };
    assert.match(await search("CAFÉ"), /portable-unicode-match/);
    const edited = await fetch(`${base}/api/media/portable-index-fixture`, { method: "PATCH", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ title: "ÉTÉ portable-updated-match" }), signal: AbortSignal.timeout(10000) });
    assert.equal(edited.status, 200, await edited.text());
    assert.match(await search("été"), /portable-updated-match/);
    assert.doesNotMatch(await search("café"), /portable-updated-match/);
    const login = await request("/api/auth/login", credentials);
    assert.equal(login.response.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.success, true);
    const second = await request("/api/auth/register", { username: "portable_test_user", password: "portable-test-password" });
    assert.equal(second.response.status, 403, "Registration is closed after the first administrator by default");
    const openRegistration = await request("/api/settings", { REGISTRATION_OPEN: "true" }, cookie);
    assert.equal(openRegistration.response.status, 200);
    const enabledSecond = await request("/api/auth/register", { username: "portable_test_user", password: "portable-test-password" });
    assert.equal(enabledSecond.response.status, 200, JSON.stringify(enabledSecond.data));
    assert.equal(enabledSecond.data.user.role, "USER");
    const duplicate = await request("/api/auth/register", credentials);
    assert.equal(duplicate.response.status, 400);
    // Run recovery in a separate process so the Prisma DLL is released before
    // deleting the isolated Windows test folder. Never touch the source DB.
    const recovery = execFileSync(process.execPath, ["-e", `
      const { PrismaClient } = require('@prisma/client');
      const { resetPassword } = require('./scripts/reset-password.cjs');
      const bcrypt = require('bcryptjs');
      let input = '';
      process.stdin.on('data', chunk => input += chunk);
      process.stdin.on('end', async () => {
        const data = JSON.parse(input);
        const db = new PrismaClient();
        try {
          const before = await db.user.findUnique({ where: { username: data.username } });
          await resetPassword(db, data.username, data.password);
          const after = await db.user.findUnique({ where: { username: data.username } });
          console.log(JSON.stringify({
            sameId: before.id === after.id,
            sameRole: before.role === after.role,
            hashed: after.password !== data.password && await bcrypt.compare(data.password, after.password),
            userCount: await db.user.count(),
          }));
        } catch (error) { console.error(error.message); process.exitCode = 1; }
        finally { await db.$disconnect(); }
      });
    `], {
      cwd: isolatedDir,
      env: { ...process.env, DATABASE_URL: `file:${path.join(isolatedDir, "prisma/dev.db").replaceAll("\\", "/")}` },
      input: JSON.stringify({ username: credentials.username, password: "new-portable-test-password" }),
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
    });
    assert.deepEqual(JSON.parse(recovery), { sameId: true, sameRole: true, hashed: true, userCount: 2 });
    assert.equal((await request("/api/auth/login", credentials)).response.status, 401);
    assert.equal((await request("/api/auth/login", { ...credentials, password: "new-portable-test-password" })).response.status, 200);
    const manual = await fetch(`${base}/deploy-manual.html`);
    assert.equal(manual.status, 200);
    assert.match(await manual.text(), /배포 매뉴얼/);
  } finally {
    if (server && server.exitCode === null) {
      server.kill();
      await serverClosed;
    }
    // Delete only the unique test directory created inside the system temp root.
    assert.equal(path.dirname(isolatedDir), tempRoot);
    assert.ok(path.basename(isolatedDir).startsWith("media-server-portable-"));
    fs.rmSync(isolatedDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
