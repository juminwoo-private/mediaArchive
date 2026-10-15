import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

/** 인물·태그 목록과 사용 횟수 — 입력 자동완성과 분류 관리 화면에서 사용 */
export async function GET() {
  const user = await getSessionUser();
  const visible = visibleMediaWhere(user);
  const [persons, tags] = await Promise.all([
    prisma.person.findMany({ where: { OR: [{ medias: { none: {} } }, { medias: { some: visible } }] }, include: { _count: { select: { medias: { where: visible } } } }, orderBy: { name: "asc" } }),
    prisma.tag.findMany({ where: { OR: [{ medias: { none: {} } }, { medias: { some: { media: visible } } }] }, include: { _count: { select: { medias: { where: { media: visible } } } } }, orderBy: { name: "asc" } }),
  ]);
  return NextResponse.json({
    persons: persons.map(p => ({ id: p.id, name: p.name, count: p._count.medias })),
    tags: tags.map(t => ({ id: t.id, name: t.name, count: t._count.medias })),
  });
}
