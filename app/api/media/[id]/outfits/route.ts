import { NextResponse } from "next/server";
import { outfitAccess, outfitBody, outfitError } from "@/lib/outfit-api";
import { captureOutfitFrame, candidateFrame } from "@/lib/outfit-capture";
import { getOutfits, saveOutfitCapture } from "@/lib/media-outfits";
import { validOutfitTime, MAX_OUTFITS } from "@/lib/outfits-shared";
import { outfitAnalysisStatus } from "@/lib/outfit-analysis";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
  const { id } = await params;
  const access = await outfitAccess(id);
  if (access.error) return access.error;
  return NextResponse.json({ outfits: await getOutfits(id), ...outfitAnalysisStatus() }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  try {
    const body = await outfitBody(req);
    if (!body) throw new Error("입력 내용을 확인해 주세요");
    if ((await getOutfits(id)).length >= MAX_OUTFITS) throw new Error(`착장 사진은 ${MAX_OUTFITS}장까지 저장할 수 있습니다`);
    let image: Buffer;
    let timeSec: number;
    if (body.ticket !== undefined) {
      const frame = candidateFrame(id, access.user!.id, body.ticket, body.index);
      if (!frame) throw new Error("사진 후보가 만료되었습니다. 다시 추출해 주세요");
      ({ image, timeSec } = frame);
    } else {
      if (!validOutfitTime(body.timeSec, access.media!.durationSec)) throw new Error("영상 안의 시각을 선택해 주세요");
      timeSec = body.timeSec;
      image = await captureOutfitFrame(access.media!.filePath, timeSec);
    }
    const outfit = await saveOutfitCapture(id, timeSec, image);
    return NextResponse.json({ outfit }, { status: 201 });
  } catch (error) { return outfitError(error); }
}
