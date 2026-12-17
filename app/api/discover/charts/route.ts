import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin, unauthorized, type SessionUser } from "@/lib/api-auth";
import { readChartData, refreshChart } from "@/lib/music-charts";
import { chartLibraryMatches } from "@/lib/music-chart-library";
import { chartPersonMatches } from "@/lib/music-chart-person";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  return chartResponse(user);
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (!isAdmin(user)) return forbidden();
  const term = new URL(request.url).searchParams.get("term");
  if (term !== "week" && term !== "month") return NextResponse.json({ error: "집계 단위를 선택하세요." }, { status: 400 });
  try {
    await refreshChart(term, true);
  } catch {
    return NextResponse.json({ error: "차트 확인 실패" }, { status: 502 });
  }
  return chartResponse(user);
}

async function chartResponse(user: SessionUser) {
  const [data, saved] = await Promise.all([readChartData(), chartLibraryMatches(user)]);
  const people = await chartPersonMatches(data, user);
  return NextResponse.json({ data, saved, people }, { headers: { "Cache-Control": "private, no-store" } });
}
