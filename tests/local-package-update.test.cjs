/* eslint-disable @typescript-eslint/no-require-imports -- Node packaging integration tests. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const project = path.resolve(__dirname, "..");

test("Windows package installer updates code, preserves live data, and rolls back failed copies", { skip: process.platform !== "win32" }, async () => {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tempRoot, "media-package-update-"));
  const live = path.join(root, "dist/MediaServer-Local");
  const stage = path.join(root, "dist/.package-local-test/MediaServer-Local");
  function write(base, relative, contents) {
    const filename = path.join(base, relative);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  }
  const sourcePath = path.join(live, "prisma/dev.db");
  const db = new PrismaClient({ datasources: { db: { url: `file:${sourcePath.replaceAll("\\", "/")}` } } });
  let runningFixture;
  const invoke = () => {
    const out = fs.openSync(path.join(root, "installer-stdout.log"), "w");
    const err = fs.openSync(path.join(root, "installer-stderr.log"), "w");
    try {
      execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(project, "scripts/install-local-package.ps1"), "-ProjectRoot", root, "-PackageDir", live, "-StageDir", stage, "-Port", "59139"], { windowsHide: true, stdio: ["ignore", out, err] });
      return fs.readFileSync(path.join(root, "installer-stdout.log"), "utf8");
    } catch (error) {
      throw new Error(`Installer failed:\n${fs.readFileSync(path.join(root, "installer-stdout.log"), "utf8")}\n${fs.readFileSync(path.join(root, "installer-stderr.log"), "utf8")}`, { cause: error });
    } finally { fs.closeSync(out); fs.closeSync(err); }
  };
  try {
    write(root, "scripts/copy-local-library.cjs", fs.readFileSync(path.join(project, "scripts/copy-local-library.cjs"), "utf8").replace('require("@prisma/client")', `require(${JSON.stringify(require.resolve("@prisma/client"))})`));
    write(root, "scripts/start-local-server.cjs", fs.readFileSync(path.join(project, "scripts/start-local-server.cjs")));
    for (const [relative, contents] of Object.entries({
      ".next/BUILD_ID": "previous-build", "node_modules/marker.txt": "previous-runtime", "server.js": "previous-server", "package.json": "{}",
      "prisma/schema.prisma": fs.readFileSync(path.join(project, "prisma/schema.prisma"), "utf8"),
      "scripts/reset-password.cjs": "previous-recovery", "public/icon.txt": "previous-icon",
      "public/media/keep.mp4": "user-video", "public/media/persons/keep.webp": "user-photo",
      ".env": "existing-config", "secret.key": "existing-key", "server.bat": "existing-launcher", "start.bat": "existing-start",
      "app/page.tsx": "traced-source", "tests/stale.test.cjs": "traced-test", "missav_cookies_fixture.txt": "private-cookie",
    })) write(live, relative, contents);
    fs.closeSync(fs.openSync(sourcePath, "w"));
    execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "db", "push", "--schema", path.join(live, "prisma/schema.prisma"), "--skip-generate"], { env: { ...process.env, DATABASE_URL: `file:${sourcePath.replaceAll("\\", "/")}` }, windowsHide: true, stdio: "pipe" });
    await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    const user = await db.user.create({ data: { username: "deployed-user", password: "stored-hash", role: "ADMIN" } });
    const media = await db.media.create({ data: { title: "Deployed data", filePath: "/media/keep.mp4", type: "VIDEO", userId: user.id } });
    await db.watchProgress.create({ data: { userId: user.id, mediaId: media.id, position: 137, duration: 600 } });
    await db.favorite.create({ data: { userId: user.id, mediaId: media.id } });
    for (const [relative, contents] of Object.entries({
      ".next/BUILD_ID": "updated-build", "node_modules/marker.txt": "updated-runtime", "server.js": "updated-server", "package.json": "{}",
      "prisma/schema.prisma": "updated-schema", "prisma/dev.db": "stale-stage-database",
      "scripts/reset-password.cjs": "updated-recovery", "public/icon.txt": "updated-icon", "public/media/persons/staged.webp": "staged-photo",
    })) write(stage, relative, contents);
    const preserved = [".env", "secret.key", "server.bat", "start.bat", "public/media/keep.mp4", "public/media/persons/keep.webp"];
    const expected = preserved.map(relative => fs.readFileSync(path.join(live, relative), "utf8"));
    assert.match(invoke(), /code updated/);
    assert.equal(fs.readFileSync(path.join(live, ".next/BUILD_ID"), "utf8"), "updated-build");
    assert.equal(fs.readFileSync(path.join(live, "public/icon.txt"), "utf8"), "updated-icon");
    assert.equal(fs.existsSync(path.join(live, "app")), false);
    assert.equal(fs.existsSync(path.join(live, "tests")), false);
    assert.equal(fs.existsSync(path.join(live, "missav_cookies_fixture.txt")), false);
    assert.deepEqual(preserved.map(relative => fs.readFileSync(path.join(live, relative), "utf8")), expected);
    assert.equal((await db.user.findFirst()).username, "deployed-user");
    assert.equal((await db.watchProgress.findFirst()).position, 137);

    assert.equal(await db.favorite.count(), 1);
    assert.equal((await db.media.findFirst()).filePath, "/media/keep.mp4");
    const snapshot = new PrismaClient({ datasources: { db: { url: `file:${path.join(stage, "prisma/dev.db").replaceAll("\\", "/")}` } } });
    try { assert.equal((await snapshot.user.findFirst()).username, "deployed-user"); } finally { await snapshot.$disconnect(); }
    assert.equal(fs.readFileSync(path.join(stage, "public/media/persons/keep.webp"), "utf8"), "user-photo");

    write(stage, ".next/BUILD_ID", "failed-update");
    fs.unlinkSync(path.join(stage, "scripts/reset-password.cjs"));
    assert.throws(invoke);
    assert.equal(fs.readFileSync(path.join(live, ".next/BUILD_ID"), "utf8"), "updated-build");
    assert.equal(fs.readFileSync(path.join(live, "scripts/reset-password.cjs"), "utf8"), "updated-recovery");
    assert.deepEqual(preserved.map(relative => fs.readFileSync(path.join(live, relative), "utf8")), expected);
    assert.equal((await db.watchProgress.findFirst()).position, 137);
    assert.equal(fs.readdirSync(path.join(root, "dist")).filter(name => name.startsWith("MediaServer-Local-backup-")).length, 2);

    // A failed build must never delete the installed package or its prior ZIP.
    write(root, "scripts/make-package.ps1", fs.readFileSync(path.join(project, "scripts/make-package.ps1")));
    write(live, "server.bat", "set PORT=59139\r\n");
    write(root, "dist/MediaServer-Local.zip", "previous-zip");
    write(root, "fail-build.ps1", `function npm { $global:LASTEXITCODE = 17 }\n& '${path.join(root, "scripts/make-package.ps1").replaceAll("'", "''")}' -UseCurrentLibrary\n`);
    assert.throws(() => execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "fail-build.ps1")], { windowsHide: true, stdio: "pipe" }));
    assert.equal(fs.readFileSync(path.join(live, ".next/BUILD_ID"), "utf8"), "updated-build");
    assert.equal(fs.readFileSync(path.join(root, "dist/MediaServer-Local.zip"), "utf8"), "previous-zip");
    assert.equal((await db.watchProgress.findFirst()).position, 137);

    // Restart an actual running server whose first HTTP response exceeds 2s.
    // The listener is a child of server.js, matching Next's possible process tree.
    const delayedServer = 'const {spawn}=require("node:child_process");const child=spawn(process.execPath,["-e",`require("node:http").createServer((req,res)=>setTimeout(()=>res.end("ready"),3000)).listen(59139,"127.0.0.1")`],{stdio:"inherit"});child.on("exit",code=>process.exit(code??0));';
    write(live, "server.js", delayedServer);
    write(live, "server.bat", '@echo off\r\nnode "%~dp0server.js"\r\n');
    write(stage, "server.js", delayedServer);
    write(stage, "scripts/reset-password.cjs", "updated-recovery");
    runningFixture = spawn(process.execPath, [path.join(live, "server.js")], { windowsHide: true, stdio: "ignore" });
    const readyDeadline = Date.now() + 15_000;
    let firstResponse;
    do {
      firstResponse = await fetch("http://127.0.0.1:59139/", { signal: AbortSignal.timeout(4500) }).catch(() => null);
      if (!firstResponse && runningFixture.exitCode === null) await new Promise(resolve => setTimeout(resolve, 200));
    } while (!firstResponse && runningFixture.exitCode === null && Date.now() < readyDeadline);
    assert.equal(firstResponse?.status, 200, "The delayed test server should accept connections");
    assert.match(invoke(), /code updated/);
    assert.equal((await fetch("http://127.0.0.1:59139/")).status, 200);
    assert.equal((await db.watchProgress.findFirst()).position, 137);
  } finally {
    runningFixture?.kill();
    if (runningFixture) execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-NetTCPConnection -LocalPort 59139 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; exit 0"], { windowsHide: true, stdio: "pipe" });
    execFileSync("powershell.exe", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine.Contains('${path.join(live, "server.js").replaceAll("'", "''")}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { windowsHide: true, stdio: "pipe" });
    await db.$disconnect();
    assert.equal(path.dirname(root), tempRoot);
    assert.ok(path.basename(root).startsWith("media-package-update-"));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
