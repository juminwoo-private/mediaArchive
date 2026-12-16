import type { Metadata } from "next";
import Link from "next/link";
import Icon from "@/components/Icon";
import LookbookFeed from "@/components/LookbookFeed";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { ensureOutfitSchema } from "@/lib/media-outfits";
import { lookbookMediaWhere } from "@/lib/lookbook-filter";
import { parseOutfitProducts, type OutfitProduct } from "@/lib/outfits-shared";

export const metadata: Metadata = { title: "무대 룩북" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

export default async function LookbookPage({ searchParams }: { searchParams: Promise<{ page?: string | string[]; person?: string | string[] }> }) {
  const [user, params] = await Promise.all([getSessionUser(), searchParams, ensureOutfitSchema()]);
  const personId = typeof params.person === "string" ? params.person || undefined : undefined;
  const where = { media: lookbookMediaWhere(user, personId) };
  const [total, person] = await Promise.all([
    prisma.mediaOutfit.count({ where }),
    personId ? prisma.person.findFirst({
      where: { id: personId, medias: { some: lookbookMediaWhere(user, personId) } },
      select: { id: true, name: true },
    }) : null,
  ]);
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

  function pageHref(target: number) {
    const query = new URLSearchParams();
    if (personId) query.set("person", personId);
    if (target > 1) query.set("page", String(target));
    return query.size ? `/lookbook?${query}` : "/lookbook";
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">무대 룩북</h1>
          <p className="page-subtitle">{person ? `${person.name}의 무대 착장` : "저장한 무대 착장을 둘러보고 사진 속 제품을 확인하세요."}</p>
        </div>
        {personId && <Link className="btn btn-ghost btn-sm" href="/lookbook">전체 룩북</Link>}
      </div>
      {photos.length ? <LookbookFeed photos={photos} /> : (
        <div className="empty-state">
          <span className="empty-state-icon"><Icon name="image" size={28} /></span>
          <h2 className="empty-state-title">아직 저장된 착장이 없습니다</h2>
          <p className="empty-state-desc">영상의 착장 정보에서 장면을 캡처하고 제품을 등록하면 여기서 모아볼 수 있어요.</p>
          <Link className="btn btn-primary" href={person ? `/library?${new URLSearchParams({ person: person.name })}` : "/library"}>영상 고르기 <Icon name="chevronRight" size={16} /></Link>
        </div>
      )}
      {lastPage > 1 && <nav className="pagination" aria-label="룩북 페이지 이동">
        {page > 1 && <Link className="page-btn" href={pageHref(page - 1)}>이전</Link>}
        <span>{page} / {lastPage}</span>
        {page < lastPage && <Link className="page-btn" href={pageHref(page + 1)}>다음</Link>}
      </nav>}
    </div>
  );
}
