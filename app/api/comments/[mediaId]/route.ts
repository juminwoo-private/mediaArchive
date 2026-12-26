import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 10;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  try {
    const { mediaId } = await params;
    const user = await getSessionUser();
    if (!await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(user) }, select: { id: true } })) return notFound();
    const { searchParams } = new URL(req.url);
    // 숫자가 아닌 page 값(?page=abc)은 1페이지로 처리
    const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);

    const [comments, total] = await Promise.all([
      prisma.comment.findMany({
        where: { mediaId },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        include: {
          user: { select: { id: true, username: true, role: true } },
        },
      }),
      prisma.comment.count({ where: { mediaId } }),
    ]);

    return NextResponse.json({
      comments,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    }

    const { mediaId } = await params;
    if (!await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(session) }, select: { id: true } })) return notFound();
    const body = await req.json().catch(() => null);
    const content = body && typeof body === "object" ? (body as { content?: unknown }).content : undefined;

    if (typeof content !== "string" || !content.trim()) {
      return NextResponse.json({ error: "댓글 내용을 입력하세요" }, { status: 400 });
    }
    if (content.trim().length > 1000) {
      return NextResponse.json({ error: "댓글은 1000자 이하로 입력하세요" }, { status: 400 });
    }

    const comment = await prisma.comment.create({
      data: {
        content: content.trim(),
        mediaId,
        userId: session.id,
      },
      include: {
        user: { select: { id: true, username: true, role: true } },
      },
    });

    return NextResponse.json(comment, { status: 201 });
  } catch (error: unknown) {
    console.error("[api/comments POST]", error);
    return NextResponse.json({ error: "댓글을 저장하지 못했습니다." }, { status: 500 });
  }
}
