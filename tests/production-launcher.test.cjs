const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const scriptDir = path.join(__dirname, "..", "scripts");
const launcher = fs.readFileSync(path.join(scriptDir, "run-next.js"), "utf8");

function launch({ command = ["start"], port, build = true, occupied = false } = {}) {
  return new Promise((resolve, reject) => {
    const calls = [];
    const exited = Symbol("exit");
    let evaluating = true;
    const fakeProcess = {
      argv: ["node", "run-next.js", ...command],
      env: { NODE_ENV: "development" },
      execPath: "node",
      chdir: () => {},
      exit: status => {
        resolve({ status, calls });
        if (evaluating) throw exited;
      },
    };
    const probe = new EventEmitter();
    probe.listen = (portNumber, host) => {
      calls.push(["probe", portNumber, host]);
      queueMicrotask(() => {
        if (occupied) probe.emit("error", { code: "EADDRINUSE" });
        else probe.emit("listening");
      });
    };
    probe.close = done => done();
    const dependencies = {
      "node:net": { createServer: () => probe },
      "node:fs": { existsSync: () => build },
      "node:path": path,
      "node:child_process": {
        spawnSync: (_node, args, { cwd, env }) => {
          calls.push(["next", args, cwd, env.PORT]); return { status: 0 };
        },
      },
      "@next/env": {
        loadEnvConfig: (_root, dev) => {
          calls.push(["env", dev, fakeProcess.env.NODE_ENV]);
          if (port) fakeProcess.env.PORT = port;
        },
      },
      "./restore-library.cjs": { applyPendingRestore: async () => calls.push(["restore"]) },
    };
    const load = Object.assign(id => dependencies[id], { resolve: id => id });
    try {
      vm.runInNewContext(launcher, { require: load, __dirname: scriptDir, process: fakeProcess, console: { log() {}, error() {} } });
    } catch (error) {
      if (error !== exited) reject(error);
    } finally {
      evaluating = false;
    }
  });
}

test("production runs the built app on 7788, or the configured port", async () => {
  const root = path.dirname(scriptDir);
  for (const port of [undefined, "8444"]) {
    const result = await launch({ port });
    const effective = port || "7788";
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(result.calls)), [
      ["env", false, "production"],
      ["probe", Number(effective), "::"],
      ["restore"],
      ["next", ["next/dist/bin/next", "start", "-p", effective, "-H", "0.0.0.0"], root, effective],
    ]);
  }
});

test("missing production build or existing port aborts before loading the library", async () => {
  for (const options of [{ build: false }, { occupied: true }]) {
    const result = await launch(options);
    assert.equal(result.status, 1);
    assert.ok(result.calls.every(([action]) => action === "env" || action === "probe"));
  }
});

test("development keeps its existing port default and optional Webpack bundler", async () => {
  const result = await launch({ command: ["dev", "--webpack"], build: false });
  assert.equal(result.status, 0);
  assert.equal(result.calls[0][1], true);
  assert.ok(result.calls.at(-1)[1].includes("--webpack"));
  assert.equal(result.calls.at(-1)[3], "3000");
});
