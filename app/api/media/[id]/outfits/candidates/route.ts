import { NextResponse } from "next/server";
import { outfitAccess, outfitError, outfitImageResponse } from "@/lib/outfit-api";
import { createOutfitCandidates, candidateFrame } from "@/lib/outfit-capture";
import { notFound } from "@/lib/api-auth";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Context) {
  const { id } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  try { return NextResponse.json(await createOutfitCandidates(access.media!, access.user!.id)); }
  catch (error) { return outfitError(error); }
}

export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  const query = new URL(req.url).searchParams;
  const frame = candidateFrame(id, access.user!.id, query.get("ticket"), query.has("frame") ? Number(query.get("frame")) : null);
  return frame ? outfitImageResponse(frame.image) : notFound("사진 후보가 만료되었습니다");
}
