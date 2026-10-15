import type { Prisma } from "@prisma/client";
import type { SessionUser } from "@/lib/api-auth";

export function canViewMedia(user: SessionUser | null, media: { isHidden?: boolean; userId: string | null }): boolean {
  return !media.isHidden || Boolean(user?.secretMode && (user.role === "ADMIN" || media.userId === user.id));
}

/** 비공개 영상은 시크릿 모드의 등록자·관리자에게만 반환한다. */
export function visibleMediaWhere(user: SessionUser | null): Prisma.MediaWhereInput {
  if (!user?.secretMode) return { isHidden: false };
  return user.role === "ADMIN" ? {} : { OR: [{ isHidden: false }, { userId: user.id }] };
}
