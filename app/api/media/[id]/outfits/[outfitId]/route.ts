import { NextResponse } from "next/server";
import { outfitAccess, outfitBody, outfitError, outfitImageResponse } from "@/lib/outfit-api";
import { outfitImage, updateOutfit, deleteOutfit } from "@/lib/media-outfits";
import { parseOutfitFields } from "@/lib/outfits-shared";
import { notFound } from "@/lib/api-auth";
import { resizeThumbnail } from "@/lib/resize-thumbnail";
import { thumbnailWidth } from "@/lib/thumbnail-width";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; outfitId: string }> };

export async function GET(req: Request, { params }: Context) {
  const { id, outfitId } = await params;
  const access = await outfitAccess(id);
  if (access.error) return access.error;
  const image = await outfitImage(id, outfitId);
  if (!image) return notFound();
  const width = thumbnailWidth(new URL(req.url).searchParams.get("width"));
  const resized = width ? await resizeThumbnail(Buffer.from(image), width) : null;
  return resized ? outfitImageResponse(resized, "image/webp") : outfitImageResponse(image);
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
