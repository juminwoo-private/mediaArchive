import { NextResponse } from "next/server";
import { outfitAccess, outfitError } from "@/lib/outfit-api";
import { notFound } from "@/lib/api-auth";
import { getProductImage, saveProductImage } from "@/lib/outfit-product-images";
import { MAX_PRODUCT_IMAGE_BYTES, productImageUrl } from "@/lib/outfits-shared";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; outfitId: string; productId: string }> };

export async function GET(_req: Request, { params }: Context) {
  const { id, outfitId, productId } = await params;
  const access = await outfitAccess(id);
  if (access.error) return access.error;
  const photo = await getProductImage(id, outfitId, productId);
  return photo ? new NextResponse(new Uint8Array(photo.image), { headers: { "Content-Type": photo.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } }) : notFound("제품 사진을 찾을 수 없습니다");
}

export async function POST(req: Request, { params }: Context) {
  const { id, outfitId, productId } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  try {
    if (Number(req.headers.get("content-length")) > MAX_PRODUCT_IMAGE_BYTES + 65536) throw new Error("사진은 5MB 이하로 첨부해 주세요.");
    const form = await req.formData();
    const file = form.get("image");
    if (!(file instanceof File) || !file.size) throw new Error("첨부할 사진 파일을 선택해 주세요.");
    if (file.size > MAX_PRODUCT_IMAGE_BYTES) throw new Error("사진은 5MB 이하로 첨부해 주세요.");
    const saved = await saveProductImage(id, outfitId, productId, Buffer.from(await file.arrayBuffer()));
    if (!saved) return notFound("착장 사진을 찾을 수 없습니다");
    return NextResponse.json({ imageUrl: `${productImageUrl(id, outfitId, productId)}?v=${Date.now()}` });
  } catch (error) { return outfitError(error); }
}
