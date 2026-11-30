import type { Metadata } from "next";
import Link from "next/link";
import Icon from "@/components/Icon";
import LookbookFeed from "@/components/LookbookFeed";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { parseOutfitProducts, type OutfitProduct } from "@/lib/outfits-shared";

export const metadata: Metadata = { title: "무대 룩북" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

export default async function LookbookPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const [user, params] = await Promise.all([getSessionUser(), searchParams, ensureOutfitSchema()]);
  const where = { media: { AND: [visibleMediaWhere(user), { type: "VIDEO" }] } };
  const total = await prisma.mediaOutfit.count({ where });
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requested = typeof params.page === "string" ? Number(params.page) : 1;
  const page = Math.min(lastPage, Number.isSafeInteger(requested) && requested >= 1 ? requested : 1);
  const rows = await prisma.mediaOutfit.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true, timeSec: true, description: true, products: true,
      media: { select: { id: true, title: true, recordedAt: true, person: { select: { name: true } } } },
    },
  });
  const photos = rows.map(row => {
    let products: OutfitProduct[] = [];
    try { products = parseOutfitProducts(JSON.parse(row.products)); } catch { /* Older photos can lack product details. */ }
    return {
      id: row.id,
      timeSec: row.timeSec,
      description: row.description,
      media: row.media,
      hotspots: products.flatMap(item => item.detailBounds ? [{
        id: item.id, category: item.category, name: item.product, brand: item.brand,
        status: item.status, bounds: item.detailBounds,
      }] : []),
    };
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">무대 룩북</h1>
          <p className="page-subtitle">저장한 무대 착장을 둘러보고 사진 속 제품을 확인하세요.</p>
        </div>
      </div>
      {photos.length ? <LookbookFeed photos={photos} /> : (
        <div className="empty-state">
          <span className="empty-state-icon"><Icon name="image" size={28} /></span>
          <h2 className="empty-state-title">아직 저장된 착장이 없습니다</h2>
          <p className="empty-state-desc">영상의 착장 정보에서 장면을 캡처하고 제품을 등록하면 여기서 모아볼 수 있어요.</p>
          <Link className="btn btn-primary" href="/library">영상 고르기 <Icon name="chevronRight" size={16} /></Link>
        </div>
      )}
      {lastPage > 1 && <nav className="pagination" aria-label="룩북 페이지 이동">
        {page > 1 && <Link className="page-btn" href={page === 2 ? "/lookbook" : `/lookbook?page=${page - 1}`}>이전</Link>}
        <span>{page} / {lastPage}</span>
        {page < lastPage && <Link className="page-btn" href={`/lookbook?page=${page + 1}`}>다음</Link>}
      </nav>}
    </div>
  );
}
