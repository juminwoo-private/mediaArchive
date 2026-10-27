// 사진을 DB에 함께 보관하므로 배포판 업데이트·SQLite 백업 시 사진도 따라간다.
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { buildOutfitContext } from "@/lib/outfit-search";
import { EMPTY_OUTFIT, MAX_OUTFITS, productImageUrl, outfitProducts, withOutfitProducts, parseOutfitProducts, parseOutfitPeople, parseOutfitFields, resetWearerEvidence, type Outfit, type OutfitFields, type OutfitItem, type OutfitProduct } from "@/lib/outfits-shared";

let ready: Promise<void> | undefined;
export function ensureOutfitSchema(): Promise<void> {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "MediaOutfit" (
      "id" TEXT NOT NULL PRIMARY KEY, "mediaId" TEXT NOT NULL, "timeSec" REAL NOT NULL,
      "image" BLOB NOT NULL, "description" TEXT NOT NULL DEFAULT '', "searchQuery" TEXT NOT NULL DEFAULT '',
      "brand" TEXT NOT NULL DEFAULT '', "product" TEXT NOT NULL DEFAULT '', "sourceUrl" TEXT NOT NULL DEFAULT '',
      "shopUrl" TEXT NOT NULL DEFAULT '', "status" TEXT NOT NULL DEFAULT 'unknown', "commerce" TEXT NOT NULL DEFAULT 'none',
      "advertiser" TEXT NOT NULL DEFAULT '', "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "MediaOutfit_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "MediaOutfit_mediaId_idx" ON "MediaOutfit"("mediaId")`);
    const columns = await prisma.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("MediaOutfit")');
    for (const column of ["products", "people"]) if (!columns.some(existing => existing.name === column)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "MediaOutfit" ADD COLUMN "${column}" TEXT NOT NULL DEFAULT '[]'`).catch(async error => {
        const current = await prisma.$queryRawUnsafe<{ name: string }[]>('PRAGMA table_info("MediaOutfit")');
        if (!current.some(existing => existing.name === column)) throw error;
      });
    }
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "OutfitProductImage" (
      "outfitId" TEXT NOT NULL, "productId" TEXT NOT NULL, "image" BLOB NOT NULL, "contentType" TEXT NOT NULL,
      PRIMARY KEY ("outfitId", "productId"),
      FOREIGN KEY ("outfitId") REFERENCES "MediaOutfit"("id") ON DELETE CASCADE ON UPDATE CASCADE
    )`);
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}

// 목록에는 이미지 BLOB을 싣지 않는다. 사진 API에서 한 장씩 읽는다.
export async function getOutfits(mediaId: string): Promise<Outfit[]> {
  await ensureOutfitSchema();
  const rows = await prisma.$queryRaw<(Omit<Outfit, "products" | "people"> & { products: string; people: string })[]>`SELECT "id", "timeSec", "description", "searchQuery", "brand", "product", "sourceUrl", "shopUrl", "status", "commerce", "advertiser", "products", "people"
    FROM "MediaOutfit" WHERE "mediaId" = ${mediaId} ORDER BY "timeSec", "createdAt"`;
  return rows.map(row => {
    let products: OutfitProduct[];
    try { products = parseOutfitProducts(JSON.parse(row.products)); } catch { products = []; }
    let people: NonNullable<OutfitFields["people"]>;
    try { people = parseOutfitPeople(JSON.parse(row.people)); } catch { people = []; }
    return { ...row, products, people };
  });
}

export async function outfitImage(mediaId: string, id: string): Promise<Uint8Array | null> {
  await ensureOutfitSchema();
  const rows = await prisma.$queryRaw<{ image: Uint8Array }[]>`SELECT "image" FROM "MediaOutfit" WHERE "mediaId" = ${mediaId} AND "id" = ${id}`;
  return rows[0]?.image ?? null;
}

export async function saveOutfitCapture(mediaId: string, timeSec: number, image: Buffer): Promise<Outfit> {
  await ensureOutfitSchema();
  const id = randomUUID();
  // 한 INSERT 안에서 개수를 확인해 동시 요청으로 제한을 넘지 않는다.
  const count = await prisma.$executeRaw`INSERT INTO "MediaOutfit" ("id", "mediaId", "timeSec", "image")
    SELECT ${id}, ${mediaId}, ${timeSec}, ${image} WHERE (SELECT COUNT(*) FROM "MediaOutfit" WHERE "mediaId" = ${mediaId}) < ${MAX_OUTFITS}`;
  if (count !== 1) throw new Error(`착장 사진은 영상마다 ${MAX_OUTFITS}장까지 저장할 수 있습니다`);
  return { id, timeSec, ...EMPTY_OUTFIT };
}

export async function updateOutfit(mediaId: string, id: string, fields: OutfitFields): Promise<Outfit | null> {
  await ensureOutfitSchema();
  const previous = (await getOutfits(mediaId)).find(row => row.id === id);
  if (!previous) return null;
  fields = parseOutfitFields({ ...previous, ...fields });
  fields.products = fields.products?.map(product => {
    const saved = previous.products?.find(item => item.id === product.id);
    const before = previous.people?.find(person => person.id === saved?.wearerId);
    const after = fields.people?.find(person => person.id === product.wearerId);
    const changed = saved && ((saved.wearerId || "") !== (product.wearerId || "") || (before && after && (before.name !== after.name || before.confirmed !== after.confirmed || JSON.stringify(before.bounds) !== JSON.stringify(after.bounds))));
    if (changed) return resetWearerEvidence(product);
    if (saved && JSON.stringify(saved.detailBounds) !== JSON.stringify(product.detailBounds)) return { ...product, evidence: "", sourceTitle: "", status: product.status === "confirmed" ? "estimated" : product.status };
    return product;
  });
  if (fields.products?.length) fields = withOutfitProducts(fields, fields.products);
  const count = await prisma.$transaction(async tx => {
    const count = await tx.$executeRaw`UPDATE "MediaOutfit" SET "description" = ${fields.description}, "searchQuery" = ${fields.searchQuery},
    "brand" = ${fields.brand}, "product" = ${fields.product}, "sourceUrl" = ${fields.sourceUrl}, "shopUrl" = ${fields.shopUrl},
    "status" = ${fields.status}, "commerce" = ${fields.commerce}, "advertiser" = ${fields.advertiser},
    "products" = COALESCE(${fields.products === undefined ? null : JSON.stringify(fields.products)}, "products"),
    "people" = ${JSON.stringify(fields.people ?? [])} WHERE "mediaId" = ${mediaId} AND "id" = ${id}`;
    if (count && fields.products !== undefined) {
      const images = await tx.$queryRaw<{ productId: string }[]>`SELECT "productId" FROM "OutfitProductImage" WHERE "outfitId" = ${id}`;
      for (const image of images) if (!fields.products.some(product => product.id === image.productId && product.imageUrl.split("?")[0] === productImageUrl(mediaId, id, image.productId))) {
        await tx.$executeRaw`DELETE FROM "OutfitProductImage" WHERE "outfitId" = ${id} AND "productId" = ${image.productId}`;
      }
    }
    return count;
  });
  return count ? (await getOutfits(mediaId)).find(row => row.id === id) ?? null : null;
}

const RELATED_MEDIA = 10;
const RELATED_ITEMS = 6;

/**
 * 같은 인물·같은 날 다른 영상에 브랜드까지 입력해 둔 착장. 같은 무대의 직캠은 대개 같은 옷이라 후보로 보여 준다.
 * 같은 날 다른 무대(공항·사녹 등)일 수도 있어 자동으로 채우지 않고, 사진을 함께 보여 사용자가 고르게 한다.
 */
export async function relatedOutfitItems(media: { id: string; personId: string | null }, date: string | null, user: SessionUser | null): Promise<OutfitItem[]> {
  if (!media.personId || !date) return [];
  const others = await prisma.media.findMany({
    where: { personId: media.personId, id: { not: media.id }, type: "VIDEO", AND: visibleMediaWhere(user) },
    select: { id: true, title: true, recordedAt: true },
  });
  const sameDay = others.filter(other => buildOutfitContext(other.title, "", other.recordedAt).date === date).slice(0, RELATED_MEDIA);
  if (!sameDay.length) return [];
  await ensureOutfitSchema();
  const items: OutfitItem[] = [];
  for (const other of sameDay) {
    for (const row of await getOutfits(other.id)) for (const product of outfitProducts(row).filter(item => item.brand)) items.push({
      origin: "related", category: product.category === "기타" ? "" : product.category, brand: product.brand, product: product.product, sourceUrl: product.sourceUrl,
      sourceTitle: other.title.slice(0, 160), verified: product.status === "confirmed", imageUrl: `/api/media/${other.id}/outfits/${row.id}`,
    });
  }
  return items.sort((a, b) => Number(b.verified) - Number(a.verified)).slice(0, RELATED_ITEMS);
}

export async function deleteOutfit(mediaId: string, id: string): Promise<boolean> {
  await ensureOutfitSchema();
  return Boolean(await prisma.$executeRaw`DELETE FROM "MediaOutfit" WHERE "mediaId" = ${mediaId} AND "id" = ${id}`);
}
