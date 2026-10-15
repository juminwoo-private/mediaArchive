import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const session = await getSession();
  const res = NextResponse.json({ session });
  res.headers.set("Cache-Control", "no-store, max-age=0");
  return res;
}
