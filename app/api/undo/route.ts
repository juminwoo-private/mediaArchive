import { getSessionUser, unauthorized, canEditMedia } from "@/lib/api-auth";
import { takeChange } from "@/lib/action-undo";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";

const conflict = () => Response.json({ error: "시간이 지났거나 내용이 변경되어 되돌릴 수 없습니다." }, { status: 409 });

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const data = await request.json().catch(() => null);
  const change = typeof data?.undo === "string" ? takeChange(user.id, data.undo) : null;
  if (!change) return conflict();
  const ok = await prisma.$transaction(async tx => {
    if (change.kind === "hide") {
      const media = await tx.media.findFirst({ where: { id: change.mediaId, isHidden: true, deletedAt: null }, select: { userId: true } });
      if (!media || !canEditMedia(user, media)) return false;
      await tx.media.update({ where: { id: change.mediaId }, data: { isHidden: false } });
      return true;
    }
    const mediaId = change.kind === "playlist" ? change.item.mediaId : change.mediaId;
    if (!await tx.media.findFirst({ where: { id: mediaId, AND: visibleMediaWhere(user) }, select: { id: true } })) return false;
    if (change.kind === "playlist") {
      const { playlistId, position } = change.item;
      if (!await tx.playlist.findFirst({ where: { id: playlistId, userId: user.id } })) return false;
      if (await tx.playlistItem.findUnique({ where: { playlistId_mediaId: { playlistId, mediaId } } })) return false;
      // A reorder or append may have occupied the removed entry's old slot.
      if (await tx.playlistItem.findFirst({ where: { playlistId, position } })) {
        await tx.playlistItem.updateMany({ where: { playlistId, position: { gte: position } }, data: { position: { increment: 1 } } });
      }
      await tx.playlistItem.create({ data: change.item });
      return true;
    }
    const where = { userId_mediaId: { userId: user.id, mediaId } };
    const current = await tx.watchProgress.findUnique({ where });
    if (current?.updatedAt.getTime() !== change.version?.getTime()) return false;
    if (!change.previous) await tx.watchProgress.delete({ where });
    else if (!current) await tx.watchProgress.create({ data: change.previous });
    else {
      const { position, duration, completed, updatedAt } = change.previous;
      await tx.watchProgress.update({ where, data: { position, duration, completed, updatedAt } });
    }
    return true;
  });
  return ok ? Response.json({ ok }) : conflict();
}
