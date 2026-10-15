// API 라우트 공용 인증 헬퍼
import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { ensureMediaVisibilitySchema } from "@/lib/media-schema";

export interface SessionUser {
  id: string;
  username: string;
  role: string;
  secretMode?: boolean;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  await ensureMediaVisibilitySchema();
  const session = await getSession();
  if (!session?.id) return null;
  return { id: String(session.id), username: String(session.username), role: String(session.role), secretMode: session.secretMode === true };
}

export const unauthorized = () => NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
export const forbidden = (message = "권한이 없습니다") => NextResponse.json({ error: message }, { status: 403 });
export const notFound = (message = "찾을 수 없습니다") => NextResponse.json({ error: message }, { status: 404 });

export const isAdmin = (user: SessionUser | null) => user?.role === "ADMIN";

/** 관리자이거나 본인이 추가한 영상이면 수정·삭제 가능 */
export const canEditMedia = (user: SessionUser | null, media: { userId: string | null }) =>
  !!user && (user.role === "ADMIN" || media.userId === user.id);
