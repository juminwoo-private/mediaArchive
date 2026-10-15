import { NextResponse } from "next/server";
import { outfitAccess, outfitBody, outfitError, outfitImageResponse } from "@/lib/outfit-api";
import { outfitImage, updateOutfit, deleteOutfit } from "@/lib/media-outfits";
import { parseOutfitFields } from "@/lib/outfits-shared";
import { notFound } from "@/lib/api-auth";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; outfitId: string }> };

export async function GET(_req: Request, { params }: Context) {
  const { id, outfitId } = await params;
  const access = await outfitAccess(id);
  if (access.error) return access.error;
  const image = await outfitImage(id, outfitId);
  return image ? outfitImageResponse(image) : notFound();
}

export async function PATCH(req: Request, { params }: Context) {
  const { id, outfitId } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  try {
    const fields = parseOutfitFields(await outfitBody(req));
    const outfit = await updateOutfit(id, outfitId, fields);
    return outfit ? NextResponse.json({ outfit }) : notFound();
  } catch (error) { return outfitError(error); }
}

export async function DELETE(_req: Request, { params }: Context) {
  const { id, outfitId } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  return await deleteOutfit(id, outfitId) ? NextResponse.json({ ok: true }) : notFound();
}
