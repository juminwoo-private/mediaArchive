import { forbidden, getSessionUser } from "@/lib/api-auth";
import { observeWork, reportWorkProgress } from "@/lib/background-work";
import { scanFileIntegrity } from "@/lib/file-integrity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Scan = { id: string; owner: string; privateMode: boolean; controller: AbortController };
const host = globalThis as typeof globalThis & { __archiveIntegrityScan?: Scan };
const headers = { "Cache-Control": "private, no-store" };
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (user?.role !== "ADMIN") return forbidden();
  const data = await request.json().catch(() => null);
  if (!validId(data?.id)) return Response.json({ error: "검사 요청이 올바르지 않습니다." }, { status: 400, headers });
  if (host.__archiveIntegrityScan) {
    return Response.json({ error: "파일 검사가 진행 중입니다. 완료 후 다시 시도해 주세요." }, { status: 409, headers });
  }

  const controller = new AbortController();
  const privateMode = Boolean(user.secretMode);
  host.__archiveIntegrityScan = { id: data.id, owner: user.id, privateMode, controller };
  const signal = AbortSignal.any([controller.signal, request.signal]);
  try {
    const id = privateMode ? "integrity:private" : "integrity:normal";
    const result = await observeWork(id, "파일 무결성 검사", () => scanFileIntegrity(user, signal, percent => reportWorkProgress(id, percent)));
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: "파일을 검사하지 못했습니다. 작업 센터를 확인하세요." }, { status: 503, headers });
  } finally {
    delete host.__archiveIntegrityScan;
  }
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (user?.role !== "ADMIN") return forbidden();
  const id = new URL(request.url).searchParams.get("id");
  const scan = host.__archiveIntegrityScan;
  if (validId(id) && scan?.id === id && scan.owner === user.id && scan.privateMode === Boolean(user.secretMode)) {
    scan.controller.abort();
  }
  return new Response(null, { status: 204, headers });
}
