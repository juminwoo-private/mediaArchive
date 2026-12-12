import { observeWork } from "@/lib/background-work";
import { NextResponse } from "next/server";
import { forbidden, getSessionUser } from "@/lib/api-auth";
import { getStorageDashboard, inspectLibrary } from "@/lib/library-inspection";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const host = globalThis as typeof globalThis & { __libraryInspectionRunning?: boolean };

export async function GET() {
  const user = await getSessionUser();
  if (user?.role !== "ADMIN") return forbidden("관리자만 저장소 상태를 볼 수 있습니다.");
  return NextResponse.json(await getStorageDashboard(user), { headers });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (user?.role !== "ADMIN") return forbidden("관리자만 보관함을 점검할 수 있습니다.");
  const data = await request.json().catch(() => null);
  const after: unknown = data?.after;
  if (!data || (after !== null && (typeof after !== "string" || !after || after.length > 100))) {
    return NextResponse.json({ error: "점검 위치가 올바르지 않습니다." }, { status: 400, headers });
  }
  if (host.__libraryInspectionRunning) {
    return NextResponse.json({ error: "다른 점검이 진행 중입니다. 완료 후 다시 시도해 주세요." }, { status: 409, headers });
  }
  host.__libraryInspectionRunning = true;
  try {
    const id = user.secretMode ? "inspection:private" : "inspection:normal";
    const result = await observeWork(id, "보관함 점검", () => inspectLibrary(user, after));
    return NextResponse.json(result, { headers });
  } catch {
    return NextResponse.json({ error: "보관함을 점검하지 못했습니다. 작업 센터를 확인하세요." }, { status: 503, headers });
  } finally {
    host.__libraryInspectionRunning = false;
  }
}
