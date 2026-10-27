import { prisma } from "@/lib/prisma";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { MAX_OUTFIT_PRODUCTS, MAX_PRODUCT_IMAGE_BYTES } from "@/lib/outfits-shared";
import { PERSON_IMAGE_FORMATS } from "@/lib/media-files";

export async function getProductImage(mediaId: string, outfitId: string, productId: string) {
  await ensureOutfitSchema();
  const rows = await prisma.$queryRaw<{ image: Uint8Array; contentType: string }[]>`SELECT p."image", p."contentType" FROM "OutfitProductImage" p
    JOIN "MediaOutfit" o ON o."id" = p."outfitId" WHERE o."mediaId" = ${mediaId} AND p."outfitId" = ${outfitId} AND p."productId" = ${productId}`;
  return rows[0] ?? null;
}

/** 장면 사진과 제품 사진을 같은 SQLite 스냅샷에 포함한다. */
export async function saveProductImage(mediaId: string, outfitId: string, productId: string, image: Buffer): Promise<boolean> {
  if (!/^[\w-]{1,80}$/.test(productId)) throw new Error("제품 ID를 확인해 주세요.");
  if (!image.length || image.length > MAX_PRODUCT_IMAGE_BYTES) throw new Error("사진은 5MB 이하로 첨부해 주세요.");
  const format = PERSON_IMAGE_FORMATS.find(format => format.test(image));
  if (!format) throw new Error("JPG·PNG·WebP 사진 파일만 첨부할 수 있습니다.");
  await ensureOutfitSchema();
  const exists = await prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "MediaOutfit" WHERE "mediaId" = ${mediaId} AND "id" = ${outfitId}`;
  if (!exists.length) return false;
  // 새 제품은 정보 저장 전에도 첨부할 수 있다. 동시 요청에서도 사진 개수 한도를 넘지 않는다.
  const changed = await prisma.$executeRaw`INSERT INTO "OutfitProductImage" ("outfitId", "productId", "image", "contentType")
    SELECT ${outfitId}, ${productId}, ${image}, ${format.type}
    WHERE (SELECT COUNT(*) FROM "OutfitProductImage" WHERE "outfitId" = ${outfitId}) < ${MAX_OUTFIT_PRODUCTS}
      OR EXISTS (SELECT 1 FROM "OutfitProductImage" WHERE "outfitId" = ${outfitId} AND "productId" = ${productId})
    ON CONFLICT ("outfitId", "productId") DO UPDATE SET "image" = excluded."image", "contentType" = excluded."contentType"`;
  if (!changed) throw new Error(`제품 사진은 착장당 ${MAX_OUTFIT_PRODUCTS}장까지 첨부할 수 있습니다. 사용하지 않는 제품을 제외하고 저장한 뒤 다시 첨부해 주세요.`);
  return true;
}
