import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { allowedMediaRoots, isAllowedMediaPath, visibleLocalMediaFile } from "@/lib/allowed-paths";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    if (user.role !== "ADMIN") return NextResponse.json({ error: "관리자만 서버 파일을 탐색할 수 있습니다" }, { status: 403 });
    const { searchParams } = new URL(req.url);
    const dirPath = searchParams.get("path");

    if (!dirPath) {
      // Default to checking common Windows drives or process.cwd()
      const drives = await allowedMediaRoots();
      // Deduplicate
      const uniqueDrives = Array.from(new Set(drives));
      
      return NextResponse.json({ 
        path: "", 
        parentPath: "",
        items: uniqueDrives.map(d => ({ name: d, isDir: true, path: d })) 
      });
    }

    const fullPath = path.resolve(dirPath);
    if (!await isAllowedMediaPath(fullPath)) return NextResponse.json({ error: "허용된 미디어 폴더만 탐색할 수 있습니다" }, { status: 403 });
    if (!fs.existsSync(fullPath)) return NextResponse.json({ error: "Path not found" }, { status: 404 });

    const visibleFile = await visibleLocalMediaFile(user);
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
      return visibleFile(item.path);
    });

    items.sort((a, b) => {
      if (a.isDir && !b.isDir) return -1;
      if (!a.isDir && b.isDir) return 1;
      return a.name.localeCompare(b.name);
    });

    const parentPath = path.dirname(fullPath);

    return NextResponse.json({ 
      path: fullPath, 
      parentPath: parentPath !== fullPath && await isAllowedMediaPath(parentPath) ? parentPath : "",
      items 
    });
  } catch (err: unknown) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
