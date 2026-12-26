import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ mediaId: string; commentId: string }> }
) {
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    }

    const { mediaId, commentId } = await params;
    if (!await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(session) }, select: { id: true } })) return notFound();
    const body = await req.json().catch(() => null);
    const content = body && typeof body === "object" ? (body as { content?: unknown }).content : undefined;

    if (typeof content !== "string" || !content.trim()) {
      return NextResponse.json({ error: "댓글 내용을 입력하세요" }, { status: 400 });
    }
    if (content.trim().length > 1000) {
      return NextResponse.json({ error: "댓글은 1000자 이하로 입력하세요" }, { status: 400 });
    }

    const existing = await prisma.comment.findUnique({ where: { id: commentId } });
    if (!existing || existing.mediaId !== mediaId) {
      return NextResponse.json({ error: "댓글을 찾을 수 없습니다" }, { status: 404 });
    }
    if (existing.userId !== session.id) {
      return NextResponse.json({ error: "본인 댓글만 수정할 수 있습니다" }, { status: 403 });
    }

    const updated = await prisma.comment.update({
      where: { id: commentId },
      data: { content: content.trim() },
      include: {
        user: { select: { id: true, username: true, role: true } },
      },
    });

    return NextResponse.json(updated);
  } catch (error: unknown) {
    console.error("[api/comments PATCH]", error);
    return NextResponse.json({ error: "댓글을 수정하지 못했습니다." }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ mediaId: string; commentId: string }> }
) {
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    }

    const { mediaId, commentId } = await params;
    if (!await prisma.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(session) }, select: { id: true } })) return notFound();

    const existing = await prisma.comment.findUnique({ where: { id: commentId } });
    if (!existing || existing.mediaId !== mediaId) {
      return NextResponse.json({ error: "댓글을 찾을 수 없습니다" }, { status: 404 });
    }

    const isOwner = existing.userId === session.id;
    const isAdmin = session.role === "ADMIN";

    if (!isOwner && !isAdmin) {
      return NextResponse.json({ error: "삭제 권한이 없습니다" }, { status: 403 });
    }

    await prisma.comment.delete({ where: { id: commentId } });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
