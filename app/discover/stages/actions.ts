"use server";

import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { showIds, type ShowId } from "@/lib/person-collection-shared";
import { guideEvidenceUrl, stageSong, validStageDate } from "@/lib/stage-guide";
import { storeStageConfirmation } from "@/lib/stage-guide-store";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

type ConfirmationResult = { error: string };

export async function confirmStage(_: ConfirmationResult, data: FormData): Promise<ConfirmationResult> {
  if (!isAdmin(await getSessionUser())) return { error: "관리자만 무대를 확인할 수 있습니다." };
  const person = data.get("person");
  const show = data.get("show") as ShowId;
  const date = data.get("date");
  const song = stageSong(data.get("song"));
  const sourceUrl = guideEvidenceUrl(data.get("source"));
  const archiveUrl = String(data.get("archive") ?? "").trim();
  const mediaId = archiveUrl ? archiveUrl.match(/^(?:https?:\/\/[^/\s]+)?\/play\/([\w-]+)(?:[?#].*)?$/u)?.[1] : undefined;
  if (typeof person !== "string" || !person || !showIds.includes(show) || typeof date !== "string" || !validStageDate(date) || !song) {
    return { error: "인물, 곡, 방송과 실제 방송일을 확인해 주세요." };
  }
  if (!sourceUrl) return { error: "방송사 또는 공식 유튜브 영상의 HTTPS 주소를 입력해 주세요." };
  if (archiveUrl && !mediaId) return { error: "보관함 재생 화면의 주소를 입력해 주세요." };
  try {
    await storeStageConfirmation(person, { show, song, date, sourceUrl, mediaId });
  } catch (error) {
    const message = error instanceof Error && ["인물을 확인해 주세요.", "선택한 인물의 공개 보관함 영상 주소를 입력해 주세요."].includes(error.message)
      ? error.message : "무대 확인을 저장하지 못했습니다.";
    return { error: message };
  }
  revalidatePath("/discover/stages");
  redirect(`/discover/stages?${new URLSearchParams({ person, song })}`);
}
