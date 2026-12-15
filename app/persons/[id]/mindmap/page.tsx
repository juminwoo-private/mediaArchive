import Link from "next/link";
import { notFound } from "next/navigation";
import Icon from "@/components/Icon";
import RadialMindmap from "@/components/RadialMindmap";
import { getSessionUser } from "@/lib/api-auth";
import { libraryOrderBy } from "@/lib/library-query";
import { DEFAULT_SORT } from "@/lib/media-filter";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { MAX_MINDMAP_ITEMS, queryMindmapItems } from "@/lib/mindmap-query";

export const metadata = { title: "인물 마인드맵" };
export const dynamic = "force-dynamic";

export default async function PersonMindmapPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, user] = await Promise.all([params, getSessionUser()]);
  const visible = visibleMediaWhere(user);
  const orderBy = libraryOrderBy(DEFAULT_SORT);
  // 최근 영상 범위 밖의 인물도 허브에서 보던 영상이 모두 연결되도록 따로 조회한다.
  const focused = await queryMindmapItems({ where: { AND: [visible, { personId: id }] }, orderBy });
  const person = focused[0]?.person;
  if (!person) notFound();

  const others = await queryMindmapItems({
    where: { AND: [visible, { OR: [{ personId: null }, { personId: { not: id } }] }] },
    orderBy,
    take: MAX_MINDMAP_ITEMS,
  });

  return (
    <div className="person-page">
      <Link href={`/persons/${encodeURIComponent(id)}`} className="back-link">
        <Icon name="arrowLeft" size={16} />
        {person.name} 인물 허브
      </Link>
      <h1 className="sr-only">{person.name} 마인드맵</h1>
      <RadialMindmap key={id} items={[...focused, ...others]} initialFocusId={id} playByPerson />
    </div>
  );
}
