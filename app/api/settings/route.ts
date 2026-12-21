import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import path from "node:path";
import { getSessionUser, forbidden } from "@/lib/api-auth";
import { invalidateAllowedMediaRootsCache } from "@/lib/allowed-paths";
import { isNetworkPath, SHARED_STORAGE_KEY, writableFolderProblem } from "@/lib/media-storage";

export const dynamic = "force-dynamic";

const ALLOWED_SETTINGS_KEYS = ["DOWNLOAD_PATH", "REGISTRATION_OPEN", SHARED_STORAGE_KEY] as const;
const ALLOWED_SETTINGS_SET = new Set<string>(ALLOWED_SETTINGS_KEYS);

// 드라이브 전체(D:\)는 막는다. NAS 공유 폴더(\\NAS\media\)는 path.parse가 그 자체를 root로 보므로 뺀다
const isDriveRoot = (value: string) => !isNetworkPath(value) && path.parse(value).root === path.resolve(value);

export async function GET() {
  if ((await getSessionUser())?.role !== "ADMIN") return forbidden("관리자만 설정을 확인할 수 있습니다");
  try {
    const settings = await prisma.settings.findMany({
      where: { key: { in: [...ALLOWED_SETTINGS_KEYS] } },
    });
    const config: Record<string, string> = {};
    for (const s of settings) {
      if (ALLOWED_SETTINGS_SET.has(s.key)) config[s.key] = s.value;
    }
    return NextResponse.json(config, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error: unknown) {
    console.error("[settings GET]", error);
    return NextResponse.json({ error: "설정을 불러오지 못했습니다" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if ((await getSessionUser())?.role !== "ADMIN") return forbidden("관리자만 설정을 변경할 수 있습니다");
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !ALLOWED_SETTINGS_SET.has(key) || typeof body[key] !== "string")) {
      return NextResponse.json({ error: "허용되지 않은 설정입니다" }, { status: 400 });
    }
    const downloadPath = body.DOWNLOAD_PATH?.trim();
    if (downloadPath && (!path.isAbsolute(downloadPath) || isDriveRoot(downloadPath))) return NextResponse.json({ error: "미디어 폴더의 절대 경로를 입력하세요. 드라이브 전체는 지정할 수 없습니다." }, { status: 400 });
    // 바뀐 경로만 실제로 써 본다 (NAS가 잠시 꺼져 있어도 다른 설정은 저장할 수 있게)
    const saved = downloadPath ? await prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } }) : null;
    const problem = downloadPath && downloadPath !== saved?.value?.trim() ? await writableFolderProblem(downloadPath) : null;
    if (problem) return NextResponse.json({ error: `저장 경로를 쓸 수 없습니다: ${problem}` }, { status: 400 });
    if (body.REGISTRATION_OPEN !== undefined && !["true", "false"].includes(body.REGISTRATION_OPEN)) return NextResponse.json({ error: "잘못된 가입 설정입니다" }, { status: 400 });
    if (body[SHARED_STORAGE_KEY] !== undefined && !["true", "false"].includes(body[SHARED_STORAGE_KEY])) return NextResponse.json({ error: "잘못된 폴더 같이 쓰기 설정입니다" }, { status: 400 });
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === "string") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (prisma as any).settings.upsert({
          where: { key },
          update: { value },
          create: { key, value }
        });
      }
    }
    if (body.DOWNLOAD_PATH !== undefined) invalidateAllowedMediaRootsCache();
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("[settings POST]", error);
    return NextResponse.json({ error: "설정을 저장하지 못했습니다" }, { status: 500 });
  }
}
