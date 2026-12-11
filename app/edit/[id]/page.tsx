import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import EditMediaForm from "@/components/EditMediaForm";
import Icon from "@/components/Icon";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const metadata: Metadata = { title: "미디어 수정" };

export default async function EditMedia({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSessionUser();

  const media = await prisma.media.findFirst({
    where: { id, AND: visibleMediaWhere(session) },
    include: {
      person: true,
      tags: { include: { tag: true } }
    }
  });

  if (!media) notFound();

  const userRole = session?.role;
  const currentUserId = session?.id;
  const canEdit = userRole === "ADMIN" || (media.userId && media.userId === currentUserId);

  if (!canEdit) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon is-danger">
          <Icon name="lock" size={28} />
        </div>
        <h1 className="empty-state-title">권한 없음</h1>
        <p className="empty-state-desc">본인이 등록한 미디어만 수정할 수 있습니다.</p>
        <div className="empty-state-actions">
          <Link href="/" className="btn btn-secondary">
            <Icon name="arrowLeft" size={16} />
            목록으로
          </Link>
        </div>
      </div>
    );
  }

  const serializableMedia = {
    ...media,
    sourceUrl: media.sourceUrl || "",
    filePath: media.filePath || "",
    thumbnailPath: media.thumbnailPath || "",
    memo: media.memo || "",
    recordedAt: media.recordedAt ? media.recordedAt.toISOString() : undefined,
    createdAt: media.createdAt.toISOString()
  };

  return (
    <div className="page-narrow">
      {/* 4번: 뒤로가기 */}
      <div style={{ marginBottom: "0.75rem" }}>
        <Link href={`/play/${id}`} className="back-link">
          <Icon name="arrowLeft" size={17} />
          돌아가기
        </Link>
      </div>
      <EditMediaForm media={serializableMedia} isAdmin={userRole === "ADMIN"} />
    </div>
  );
}
