import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { readChartData } from "@/lib/music-charts";
import { chartLibraryMatches } from "@/lib/music-chart-library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const [data, saved] = await Promise.all([readChartData(), chartLibraryMatches(user)]);
  return NextResponse.json({ data, saved }, { headers: { "Cache-Control": "private, no-store" } });
}
