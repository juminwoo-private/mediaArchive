const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

test("카드 검사 API는 공개 범위에 포함된 파일만 검사하고 존재하는 현재 원본의 백업만 확인한다", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "archive-card-storage-"));
  try {
    const original = path.join(dir, "original.mp4");
    const missing = path.join(dir, "missing.mp4");
    const offline = String.raw`\\NAS\offline\video.mp4`;
    const user = { id: "fixture", role: "USER", secretMode: false };
    let session = null;
    let where;
    const rows = [
      { id: "original", filePath: original },
      { id: "missing", filePath: missing },
      { id: "offline", filePath: offline },
    ];
    const load = modules({
      "node:fs/promises": { ...fs, stat: value => String(value).startsWith(String.raw`\\NAS`)
        ? Promise.reject(Object.assign(new Error("offline fixture"), { code: "EHOSTUNREACH" }))
        : fs.stat(value) },
      "@/lib/api-auth": { getSessionUser: async () => session, unauthorized: () => new Response(null, { status: 401 }) },
      "@/lib/prisma": { prisma: { media: { findMany: args => { where = args.where; return rows; } } } },
      "@/lib/media-backup-service": { getMediaBackupStatus: async () => ({ backupFolder: dir, lastAttempt: "today", lastSuccess: "today" }) },
      "@/lib/media-storage": { isNetworkPath: p => p === offline, probeFileSystem: work => work },
      "@/lib/media-files": { resolveMediaPath: p => p },
    });
    const { GET } = load("app/api/library/availability/route.ts");
    const { manifestKey, inspectCoverage, verifyBackupCopy } = load("lib/media-backup-coverage.ts");
    const request = new Request("http://local/api/library/availability?ids=original,missing,offline,private");
    assert.equal((await GET(request)).status, 401);
    session = user;
    await fs.writeFile(original, "copied");
    const key = manifestKey(original);
    const backupPath = `files/${key}/0123456789abcdef01234567.mp4`;
    const copy = path.join(dir, backupPath);
    const { size, mtime } = await fs.stat(original);
    const data = { bytes: size, modifiedAt: mtime.toISOString() };
    await fs.mkdir(path.dirname(copy), { recursive: true });
    await fs.copyFile(original, copy);
    await fs.writeFile(path.join(dir, "manifest.json"), JSON.stringify({
      version: 1, files: { [key]: { ...data, backupPath } },
    }));
    const response = await GET(request);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(where.AND[0], { AND: [{ deletedAt: null }, { isHidden: false }] });
    assert.deepEqual(await response.json(), { backedUp: ["original"], states: { missing: "missing", offline: "offline" } });

    const coverage = await inspectCoverage();
    assert.equal(await verifyBackupCopy(coverage, original, { ...data, modifiedAt: "old" }), false);
    await fs.writeFile(copy, "truncated");
    assert.equal(await verifyBackupCopy(coverage, original, data), false);
    await fs.unlink(copy);
    assert.deepEqual((await (await GET(request)).json()).backedUp, []);
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
});
