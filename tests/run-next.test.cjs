const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function run(command, port = "7788", args = []) {
  const calls = [], exits = [];
  let restored = false;
  const root = path.resolve(__dirname, "..");
  const probe = {
    on() {},
    once(event, ready) { assert.equal(event, "listening"); this.ready = ready; },
    listen(port, host) { calls.push({ listen: [port, host] }); this.ready(); },
    close(ready) { ready(); },
  };
  const requireStub = name => {
    if (name === "node:net") return { createServer: () => probe };
    if (name === "node:fs") return { existsSync: () => true };
    if (name === "node:child_process") return { spawnSync: (file, args, options) => {
      assert.equal(restored, true, "Pending restores must finish before starting Next.js");
      calls.push({ file, args, options }); return { status: 0 };
    } };
    if (name === "@next/env") return { loadEnvConfig() {} };
    if (name === "./restore-library.cjs") return { applyPendingRestore: async () => { restored = true; } };
    return require(name);
  };
  requireStub.resolve = () => "/next-cli";
  vm.runInNewContext(fs.readFileSync(path.join(root, "scripts/run-next.js"), "utf8"), {
    require: requireStub, __dirname: path.join(root, "scripts"), console: { log() {}, error() {} },
    process: { chdir: dir => assert.equal(dir, root), argv: ["node", "run-next.js", ...(command ? [command] : []), ...args], execPath: process.execPath, env: { PORT: port }, exit: code => exits.push(code) },
  });
  await new Promise(resolve => setImmediate(resolve));
  return { calls, exits, root };
}

test("development starts with Turbopack after restore, keeping the configured port and bind address", async () => {
  for (const command of ["dev", undefined]) {
    const { calls, exits, root } = await run(command);
    assert.deepEqual(Array.from(calls[1].args), ["/next-cli", "dev", "--turbopack", "-p", "7788", "-H", "0.0.0.0"]);
    assert.equal(calls[1].options.cwd, root);
    assert.equal(calls[1].options.windowsHide, true);
    assert.deepEqual(exits, [0]);
  }
});

test("Webpack remains available as an explicit development fallback", async () => {
  const { calls, exits } = await run("dev", "7788", ["--webpack"]);
  assert.deepEqual(Array.from(calls[1].args), ["/next-cli", "dev", "--webpack", "-p", "7788", "-H", "0.0.0.0"]);
  assert.deepEqual(exits, [0]);
});

test("production start uses the archive port without development bundler options", async () => {
  const { calls, exits } = await run("start", "");
  assert.deepEqual(Array.from(calls[1].args), ["/next-cli", "start", "-p", "7788", "-H", "0.0.0.0"]);
  assert.deepEqual(exits, [0]);
});
