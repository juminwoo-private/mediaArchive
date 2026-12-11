import type { Prisma } from "@prisma/client";
import type { SessionUser } from "@/lib/api-auth";

export function canViewMedia(user: SessionUser | null, media: { isHidden?: boolean; deletedAt?: Date | string | null; userId: string | null }): boolean {
  return !media.deletedAt && (!media.isHidden || Boolean(user?.secretMode && (user.role === "ADMIN" || media.userId === user.id)));
}

/** 비공개 영상은 시크릿 모드의 등록자·관리자에게만 반환한다. */
export function visibleMediaWhere(user: SessionUser | null, includeDeleted = false): Prisma.MediaWhereInput {
  const privacy = !user?.secretMode ? { isHidden: false } : user.role === "ADMIN" ? {} : { OR: [{ isHidden: false }, { userId: user.id }] };
  return includeDeleted ? privacy : { AND: [{ deletedAt: null }, privacy] };
}

/** 휴지통의 항목과 썸네일은 복원할 수 있는 사용자만 본다. */
export function trashMediaWhere(user: SessionUser): Prisma.MediaWhereInput {
  return {
    deletedAt: { not: null },
    AND: visibleMediaWhere(user, true),
    ...(user.role === "ADMIN" ? {} : { userId: user.id }),
  };
}
