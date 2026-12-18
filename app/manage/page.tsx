import type { Metadata } from "next";
import Link from "next/link";
import { getSessionUser, isAdmin } from "@/lib/api-auth";
import Icon from "@/components/Icon";
import LoginRequired from "@/components/LoginRequired";
import TaxonomyManager from "@/components/TaxonomyManager";

export const metadata: Metadata = { title: "분류 관리" };
export const dynamic = "force-dynamic";

export default async function ManagePage({
  searchParams,
}: {
  searchParams?: Promise<{ collection?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) return <LoginRequired description="분류 관리는 관리자로 로그인해야 쓸 수 있습니다." />;
  if (!isAdmin(user)) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon is-danger"><Icon name="lock" size={28} /></div>
        <h1 className="empty-state-title">관리자 전용 화면입니다</h1>
        <p className="empty-state-desc">인물·태그 정리는 관리자만 할 수 있습니다.</p>
        <div className="empty-state-actions">
          <Link href="/library" className="btn btn-secondary">보관함으로 이동</Link>
        </div>
      </div>
    );
  }

  const query = searchParams ? await searchParams : {};
  const collectionPersonId = typeof query.collection === "string" && query.collection.trim() ? query.collection.trim() : undefined;

  return (
    <div className="page-narrow">
      <div className="page-header">
        <div>
          <h1 className="page-title">분류 관리</h1>
          <p className="page-subtitle">인물과 태그의 이름을 고치거나, 비슷한 항목을 하나로 합치거나, 지울 수 있습니다.</p>
        </div>
      </div>
      <TaxonomyManager key={collectionPersonId ?? "default"} initialCollectionPersonId={collectionPersonId} />
    </div>
  );
}
