import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/api-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const session = await getSessionUser();
  const res = NextResponse.json({ session });
  res.headers.set("Cache-Control", "no-store, max-age=0");
  return res;
}
