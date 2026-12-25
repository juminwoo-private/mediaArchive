import { observeWork } from "@/lib/background-work";
import path from "node:path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import { findRelocatableSources, isAnyAbsolutePath, relocateMediaPaths } from "@/lib/media-relocate";
import { isAllowedMediaPath } from "@/lib/allowed-paths";
import { networkShareRoot } from "@/lib/media-file-state";
import { isNetworkPath } from "@/lib/media-storage";

export const dynamic = "force-dynamic";

const isDriveRootPath = (value: string) => {
  const trimmed = value.trim();
  if (isNetworkPath(trimmed)) return networkShareRoot(trimmed) === null;
  if (/^[a-zA-Z]:[\\/]*$/.test(trimmed)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return false;
  const resolved = path.resolve(trimmed);
  const normalized = resolved.replace(/[\\/]+$/, "");
  const root = path.parse(resolved).root.replace(/[\\/]+$/, "");
  return normalized.toLowerCase() === root.toLowerCase();
};

/** 현재 저장 경로(`DOWNLOAD_PATH`)와 다른 이전 경로를 가리키는 미디어 소스 목록을 조회한다 */
export async function GET() {
  const user = await getSessionUser();
  if (!user || !isAdmin(user)) return forbidden("관리자만 영상 경로를 확인할 수 있습니다");
  try {
    const setting = await prisma.settings.findUnique({ where: { key: "DOWNLOAD_PATH" } });
    const to = setting?.value?.trim() || "";
    if (!to) {
      return NextResponse.json({ to: "", sources: [] }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const sources = await findRelocatableSources(to, user);
    return NextResponse.json({ to, sources }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[api/library/relocate GET]", error);
    return NextResponse.json({ error: "이전 저장 경로를 확인하지 못했습니다." }, { status: 500 });
  }
}

/** 이전 저장 경로의 영상 경로를 새 경로로 바꾼다 { from, to, apply } — apply가 false면 바꿀 개수만 알려 준다 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user || !isAdmin(user)) return forbidden("관리자만 영상 경로를 바꿀 수 있습니다");
  const { from, to, apply } = await req.json().catch(() => ({})) as { from?: unknown; to?: unknown; apply?: unknown };
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    from.length > 2048 ||
    to.length > 2048 ||
    from.includes("\0") ||
    to.includes("\0") ||
    !isAnyAbsolutePath(from) ||
    !path.isAbsolute(to.trim()) ||
    from.trim().toLowerCase() === to.trim().toLowerCase()
  ) {
    return NextResponse.json({ error: "서로 다른 두 폴더의 절대 경로가 필요합니다" }, { status: 400 });
  }
  const fromTrimmed = from.trim();
  const toResolved = path.resolve(to.trim());
  const fromComparable = path.isAbsolute(fromTrimmed) ? path.resolve(fromTrimmed) : fromTrimmed;
  if (fromComparable.toLowerCase() === toResolved.toLowerCase()) {
    return NextResponse.json({ error: "서로 다른 두 폴더를 선택해 주세요." }, { status: 400 });
  }
  if (isDriveRootPath(fromTrimmed) || isDriveRootPath(toResolved)) {
    return NextResponse.json({ error: "드라이브 루트 전체는 선택할 수 없습니다." }, { status: 400 });
  }
  if (!(await isAllowedMediaPath(to.trim(), true))) {
    return NextResponse.json({ error: "설정한 미디어 폴더 안의 경로만 선택할 수 있습니다." }, { status: 400 });
  }

  try {
    const scope = user.secretMode ? "private" : "normal";
    const result = apply !== true
      ? await relocateMediaPaths(from, to, false, user)
      : await observeWork(
          `reconnect:${scope}:${crypto.randomUUID()}`,
          "저장 경로 변경",
          () => relocateMediaPaths(from, to, true, user),
          res => res.skipped > 0,
        );
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[api/library/relocate POST]", error);
    return NextResponse.json({ error: "저장 경로를 확인하거나 변경하지 못했습니다." }, { status: 500 });
  }
}
