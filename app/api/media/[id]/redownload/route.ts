import { NextResponse } from "next/server";
import { downloadMedia } from "@/lib/downloader";
import { prisma } from "@/lib/prisma";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { getSessionUser, canEditMedia, unauthorized, forbidden } from "@/lib/api-auth";
import { replaceMediaFile } from "@/lib/media-db";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) return unauthorized();
    const { id } = await params;
    const { quality } = await req.json();

    const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) } });
    if (!media) return NextResponse.json({ error: "Media not found" }, { status: 404 });
    if (!canEditMedia(user, media)) return forbidden();
    if (!media.sourceUrl) return NextResponse.json({ error: "No source URL available to redownload" }, { status: 400 });

    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const onProgress = (progress: number, totalBytes?: number, estimated?: boolean) => {
            if (cancelled) return;
            controller.enqueue(encoder.encode(JSON.stringify({ progress, totalBytes, estimated }) + "\n"));
          };

          const result = await downloadMedia(media.sourceUrl!, quality || "best", { onProgress });
          const updatedMedia = await replaceMediaFile(media, result);

          if (!cancelled) {
            controller.enqueue(encoder.encode(JSON.stringify({ success: true, media: updatedMedia }) + "\n"));
            controller.close();
          }
        } catch (error: unknown) {
          if (!cancelled) {
            controller.enqueue(encoder.encode(JSON.stringify({ error: (error as Error).message }) + "\n"));
            controller.close();
          }
        }
      },
      cancel() { cancelled = true; },
    });

    return new NextResponse(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive"
      }
    });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
