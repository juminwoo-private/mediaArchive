import { observeWork } from "@/lib/background-work";
import path from "node:path";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import { relocateMediaPaths } from "@/lib/media-relocate";
import { isAllowedMediaPath } from "@/lib/allowed-paths";

export const dynamic = "force-dynamic";

const isDriveRootPath = (resolved: string) => {
  const normalized = resolved.replace(/[\\/]+$/, "");
  const root = path.parse(resolved).root.replace(/[\\/]+$/, "");
  return normalized.toLowerCase() === root.toLowerCase();
};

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
    !path.isAbsolute(from.trim()) ||
    !path.isAbsolute(to.trim()) ||
    from.trim().toLowerCase() === to.trim().toLowerCase()
  ) {
    return NextResponse.json({ error: "서로 다른 두 폴더의 절대 경로가 필요합니다" }, { status: 400 });
  }
  const fromResolved = path.resolve(from.trim());
  const toResolved = path.resolve(to.trim());
  if (fromResolved.toLowerCase() === toResolved.toLowerCase()) {
    return NextResponse.json({ error: "서로 다른 두 폴더를 선택해 주세요." }, { status: 400 });
  }
  if (isDriveRootPath(fromResolved) || isDriveRootPath(toResolved)) {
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
