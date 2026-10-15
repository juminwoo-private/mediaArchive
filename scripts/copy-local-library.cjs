/* eslint-disable @typescript-eslint/no-require-imports -- Node packaging entry point uses CommonJS. */
const fs = require("node:fs");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");

// Snapshot SQLite rather than copying its file: committed WAL writes must follow.
async function copyLocalLibrary({ root, databaseUrl, destination, snapshotOnly = false, requireIdle = false, mediaDirectory }) {
  if (!databaseUrl?.startsWith("file:")) throw new Error("A local SQLite DATABASE_URL is required.");
  root = path.resolve(root);
  const mediaRoot = mediaDirectory ? path.resolve(mediaDirectory) : path.join(root, "public", "media");
  const sourcePath = path.resolve(root, "prisma", databaseUrl.slice(5));
  destination = path.resolve(destination);
  if (!fs.existsSync(sourcePath)) throw new Error("The current library database does not exist.");
  if (sourcePath.toLowerCase() === destination.toLowerCase()) throw new Error("Cannot overwrite the source database.");
  if (fs.existsSync(destination)) throw new Error("The destination database already exists.");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const source = new PrismaClient({ datasources: { db: { url: `file:${sourcePath.replaceAll("\\", "/")}` } } });
  try {
    if (requireIdle && await source.downloadJob.count({ where: { status: { in: ["QUEUED", "RUNNING"] } } })) {
      throw new Error("Finish or cancel active downloads before updating the local package. The server was left unchanged.");
    }
    const target = destination.replaceAll("\\", "/").replaceAll("'", "''");
    await source.$executeRawUnsafe(`VACUUM INTO '${target}'`);
  } finally {
    await source.$disconnect();
  }

  const db = new PrismaClient({ datasources: { db: { url: `file:${destination.replaceAll("\\", "/")}` } } });
  const originalPath = value => value?.startsWith("/media/")
    ? path.join(mediaRoot, value.slice("/media/".length))
    : value;
  try {
    const media = await db.$queryRawUnsafe('SELECT id, filePath, thumbnailPath FROM "Media"');
    if (snapshotOnly) return { mediaCount: media.length };
    await db.$transaction(async tx => {
      for (const item of media) {
        await tx.$executeRawUnsafe(
          'UPDATE "Media" SET filePath = ?, thumbnailPath = ? WHERE id = ?',
          originalPath(item.filePath), originalPath(item.thumbnailPath), item.id
        );
      }
      const setting = await tx.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } });
      const downloadPath = setting?.value?.trim() || mediaRoot;
      const value = path.resolve(root, downloadPath);
      await tx.settings.upsert({ where: { key: "DOWNLOAD_PATH" }, create: { key: "DOWNLOAD_PATH", value }, update: { value } });
      // The original server owns pending downloads. A second server must not run them again.
      await tx.downloadJob.updateMany({
        where: { status: { in: ["QUEUED", "RUNNING"] } },
        data: { status: "CANCELED", error: null },
      });
    }, { timeout: 60000 });
    return { mediaCount: media.length };
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  const explicitRoot = process.argv[3];
  const root = explicitRoot ? path.resolve(explicitRoot) : path.resolve(__dirname, "..");
  if (!explicitRoot) require("@next/env").loadEnvConfig(root, true);
  const destination = process.argv[2];
  if (destination === "--media-directory") { console.log(process.env.MEDIA_ARCHIVE_MEDIA_DIR || path.join(root, "public", "media")); process.exit(0); }
  if (!destination) throw new Error("Usage: node scripts/copy-local-library.cjs <destination.db>");
  copyLocalLibrary({ root, databaseUrl: explicitRoot ? "file:./dev.db" : process.env.DATABASE_URL, destination, snapshotOnly: process.argv[4] === "--snapshot-only", requireIdle: process.argv[5] === "--require-idle", mediaDirectory: !explicitRoot ? process.env.MEDIA_ARCHIVE_MEDIA_DIR : undefined })
    .then(result => console.log(`Copied ${result.mediaCount} media entries with accounts and watch progress.`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { copyLocalLibrary };
