/**
 * One-time migration: copy absolute-path thumbnails to public/media/
 * and update DB records to use /media/... web paths.
 *
 * Run: npx tsx scripts/migrate-thumbnails.ts
 */

import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";

const prisma = new PrismaClient();

async function main() {
  const publicMediaDir = path.join(process.cwd(), "public", "media");
  if (!fs.existsSync(publicMediaDir)) {
    fs.mkdirSync(publicMediaDir, { recursive: true });
  }

  const all = await prisma.media.findMany({
    select: { id: true, thumbnailPath: true },
  });

  let updated = 0;
  let skipped = 0;
  let missing = 0;

  for (const record of all) {
    const thumb = record.thumbnailPath;

    // Skip: already a web path or CDN URL
    if (!thumb || thumb.startsWith("/") || thumb.startsWith("http")) {
      skipped++;
      continue;
    }

    // Absolute path (e.g. D:\Videos\... or D:/Videos/...)
    const srcPath = thumb.replace(/\//g, path.sep);

    if (!fs.existsSync(srcPath)) {
      console.warn(`[MISSING] ${srcPath}`);
      missing++;
      continue;
    }

    const filename = path.basename(srcPath);
    const destPath = path.join(publicMediaDir, filename);

    try {
      fs.copyFileSync(srcPath, destPath);
      await prisma.media.update({
        where: { id: record.id },
        data: { thumbnailPath: `/media/${filename}` },
      });
      console.log(`[OK] ${filename}`);
      updated++;
    } catch (err) {
      console.error(`[ERROR] ${filename}:`, (err as Error).message);
    }
  }

  console.log(`\nDone. updated=${updated}  skipped=${skipped}  missing=${missing}`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
