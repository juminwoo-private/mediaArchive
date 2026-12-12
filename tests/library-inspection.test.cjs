const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const sharp = require("sharp");
const { modules, root } = require("./helpers.cjs");

test("inspection paginates without selecting hidden records, flags file issues, and checks the current backup revision", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-inspection-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").split(path.sep).join("/") } } });
  try {
    const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
    for (const statement of sql.split(";").map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    const user = { id: "admin", username: "admin", role: "ADMIN" };
    await db.user.create({ data: { ...user, password: "fixture" } });
    const saved = path.join(folder, "backed-up.bin");
    const empty = path.join(folder, "empty.bin");
    const tiny = path.join(folder, "tiny.png");
    fs.writeFileSync(saved, "fixture");
    fs.writeFileSync(empty, "");
    await sharp({ create: { width: 100, height: 50, channels: 3, background: "#106136" } }).png().toFile(tiny);
    const backupFolder = path.join(folder, "copies");
    fs.mkdirSync(backupFolder);
    const hash = createHash("sha256").update(process.platform === "win32" ? saved.toLowerCase() : saved).digest("hex").slice(0, 32);
    const { size, mtime } = fs.statSync(saved);
    fs.writeFileSync(path.join(backupFolder, "manifest.json"), JSON.stringify({ version: 1, files: { [hash]: { bytes: size, modifiedAt: mtime.toISOString() } } }));
    await db.media.createMany({ data: [
      { id: "01-present", filePath: saved, thumbnailPath: tiny, fileSize: size },
      { id: "02-empty", filePath: empty, fileSize: 300, sourceUrl: "https://example.com/common" },
      { id: "03-missing", filePath: path.join(folder, "missing.mp3") },
      { id: "04-secret", filePath: saved, isHidden: true },
      { id: "05-trash", filePath: saved, deletedAt: new Date() },
      ...Array.from({ length: 24 }, (_, index) => ({ id: "link-" + String(index).padStart(2, "0"), filePath: "", sourceUrl: index ? null : "https://example.com/common" })),
    ].map(item => ({ ...item, title: item.id, type: "VIDEO" })) });
    const load = modules({
      "@/lib/prisma": { prisma: db },
      "@/lib/media-backup-service": { getMediaBackupStatus: async () => ({ backupFolder, destination: folder, lastSuccess: "2026-01-01", running: false }) },
      "@/lib/media-storage": {
        downloadDirectory: async () => folder,
        getDownloadStorageStatus: async () => ({ network: false, reachable: true }),
        isNetworkPath: () => false,
        probeFileSystem: promise => promise,
      },
    });
    const { getStorageDashboard, inspectLibrary } = load("lib/library-inspection.ts");
    const dashboard = await getStorageDashboard(user);
    assert.deepEqual(dashboard.media, { video: 2, audio: 1, videoBytes: size + 300, audioBytes: 0, imageBytes: 0, image: 0, link: 24, recordedBytes: size + 300, unknownSizes: 1 });
    const first = await inspectLibrary(user, null);
    assert.equal(first.total, 27);
    assert.equal(first.scanned, 24);
    const issues = id => first.items.find(item => item.id === id).issues.map(issue => issue.category).sort();
    assert.deepEqual(issues("01-present"), ["noPerson", "thumbnail", "untagged"]);
    assert.deepEqual(issues("02-empty"), ["damaged", "duplicate", "noPerson", "thumbnail", "unbacked", "untagged"]);
    assert.ok(issues("03-missing").includes("missing"));
    assert.ok(first.items.every(item => !["04-secret", "05-trash"].includes(item.id)));
    const second = await inspectLibrary(user, first.next);
    assert.equal(second.scanned, 3);
    assert.equal(second.next, null);
    const privateResults = await inspectLibrary({ ...user, secretMode: true }, null);
    assert.ok(privateResults.items.some(item => item.id === "04-secret" && item.issues.some(issue => issue.category === "duplicate")));
    assert.ok(!privateResults.items.some(item => item.id === "05-trash"));
  } finally {
    await db.$disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
