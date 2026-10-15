import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { resolveMediaPath, SUBTITLE_FILE } from "@/lib/media-files";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const dirPath = searchParams.get("path");

    if (!dirPath) {
      // Default to checking common Windows drives or process.cwd()
      const drives = ["C:\\", "D:\\", "E:\\", "F:\\", "Z:\\", process.cwd()].filter(d => {
        try { return fs.existsSync(d); } catch { return false; }
      });
      // Deduplicate
      const uniqueDrives = Array.from(new Set(drives));
      
      return NextResponse.json({ 
        path: "", 
        parentPath: "",
        items: uniqueDrives.map(d => ({ name: d, isDir: true, path: d })) 
      });
    }

    const fullPath = path.resolve(dirPath);
    if (!fs.existsSync(fullPath)) return NextResponse.json({ error: "Path not found" }, { status: 404 });

    const privateMedia = await prisma.media.findMany({ where: { NOT: visibleMediaWhere(user) }, select: { filePath: true, thumbnailPath: true } });
    const normalize = (value: string) => path.resolve(resolveMediaPath(value)).toLowerCase();
    const blockedPaths = new Set(privateMedia.flatMap(media => [media.filePath, media.thumbnailPath].filter((value): value is string => !!value && !value.startsWith("http")).map(normalize)));
    const blockedStems = privateMedia.map(media => { const value = normalize(media.filePath); return value.slice(0, -path.extname(value).length); });
    const items = fs.readdirSync(fullPath, { withFileTypes: true }).map(dirent => {
      let isDir = false;
      try {
        isDir = dirent.isDirectory();
      } catch {
        // ignore errors on locked files
      }
      return {
        name: dirent.name,
        isDir,
        path: path.join(fullPath, dirent.name)
      };
    }).filter(item => {
      if (item.isDir) return true;
      const value = normalize(item.path);
      return !blockedPaths.has(value) && !(SUBTITLE_FILE.test(value) && blockedStems.some(stem => value.startsWith(stem + ".")));
    });

    items.sort((a, b) => {
      if (a.isDir && !b.isDir) return -1;
      if (!a.isDir && b.isDir) return 1;
      return a.name.localeCompare(b.name);
    });

    const parentPath = path.dirname(fullPath);

    return NextResponse.json({ 
      path: fullPath, 
      parentPath: parentPath !== fullPath ? parentPath : "", 
      items 
    });
  } catch (err: unknown) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
