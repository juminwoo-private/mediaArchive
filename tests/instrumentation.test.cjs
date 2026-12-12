const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("startup jobs run only in the Node server, after restore and ownership checks", async () => {
  const saved = { NEXT_RUNTIME: process.env.NEXT_RUNTIME, NEXT_PHASE: process.env.NEXT_PHASE };
  const calls = [];
  const { register } = modules({
    "@/scripts/restore-library.cjs": { applyPendingRestore: async () => { calls.push("restore"); } },
    "@/lib/server-runtime": { ensureServerOwnership: async () => { calls.push("ownership"); } },
    "@/lib/media-schema": { ensureMediaVisibilitySchema: async () => { calls.push("schema"); } },
    "@/lib/trash-files": { recoverPendingTrash: async () => { calls.push("trash"); } },
    "@/lib/library-backups": { startAutomaticBackups: () => { calls.push("backup"); } },
    "@/lib/media-backup-service": { startAutomaticMediaBackups: () => { calls.push("file-backup"); } },
    "@/lib/music-charts": { startMusicChartUpdates: () => { calls.push("chart-update"); } },
    "@/lib/person-collection": { startPersonCollection: () => { calls.push("collect"); } },
    "@/lib/download-queue": { kickQueue: () => { calls.push("queue"); } },
  })("instrumentation.ts");
  try {
    for (const runtime of ["edge", undefined]) {
      if (runtime) process.env.NEXT_RUNTIME = runtime; else delete process.env.NEXT_RUNTIME;
      delete process.env.NEXT_PHASE;
      await register();
      assert.deepEqual(calls, []);
    }
    process.env.NEXT_RUNTIME = "nodejs";
    process.env.NEXT_PHASE = "phase-production-build";
    await register();
    assert.deepEqual(calls, []);
    delete process.env.NEXT_PHASE;
    await register();
    assert.deepEqual(calls, ["restore", "ownership", "schema", "trash", "backup", "file-backup", "chart-update", "collect", "queue"]);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
