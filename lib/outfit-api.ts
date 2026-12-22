import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, canEditMedia, unauthorized, forbidden, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export async function outfitAccess(id: string, edit = false) {
  const user = await getSessionUser();
  if (edit && !user) return { error: unauthorized() };
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
  if (!media || media.type !== "VIDEO") return { error: notFound("영상을 찾을 수 없습니다") };
  if (edit && !canEditMedia(user, media)) return { error: forbidden("등록자와 관리자만 착장을 관리할 수 있습니다") };
  return { user, media };
}

export async function outfitBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > 60000) return null;
  try { const body = JSON.parse(text); return body && typeof body === "object" && !Array.isArray(body) ? body : null; } catch { return null; }
}

export function outfitError(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "착장 처리에 실패했습니다" }, { status: 400 });
}

export function outfitImageResponse(image: Uint8Array, contentType = "image/jpeg") {
  return new NextResponse(new Uint8Array(image), { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
