import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import path from "node:path";
import fs from "node:fs";
import { getSessionUser, forbidden } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  if ((await getSessionUser())?.role !== "ADMIN") return forbidden("관리자만 설정을 확인할 수 있습니다");
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const settings = await (prisma as any).settings.findMany();
    const config: Record<string, string> = {};
    for (const s of settings) {
      config[s.key] = s.value;
    }
    return NextResponse.json(config);
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if ((await getSessionUser())?.role !== "ADMIN") return forbidden("관리자만 설정을 변경할 수 있습니다");
  try {
    const body = await req.json();
    const allowed = new Set(["DOWNLOAD_PATH", "REGISTRATION_OPEN"]);
    if (!body || typeof body !== "object" || Object.keys(body).some(key => !allowed.has(key) || typeof body[key] !== "string")) return NextResponse.json({ error: "허용되지 않은 설정입니다" }, { status: 400 });
    if (body.DOWNLOAD_PATH?.trim() && (!path.isAbsolute(body.DOWNLOAD_PATH) || !fs.existsSync(body.DOWNLOAD_PATH) || !fs.statSync(body.DOWNLOAD_PATH).isDirectory() || path.parse(body.DOWNLOAD_PATH).root === path.resolve(body.DOWNLOAD_PATH))) return NextResponse.json({ error: "존재하는 미디어 폴더의 절대 경로를 입력하세요. 드라이브 전체는 지정할 수 없습니다." }, { status: 400 });
    if (body.REGISTRATION_OPEN !== undefined && !["true", "false"].includes(body.REGISTRATION_OPEN)) return NextResponse.json({ error: "잘못된 가입 설정입니다" }, { status: 400 });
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
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
