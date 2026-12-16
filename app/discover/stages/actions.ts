"use server";

import { getSessionUser, isAdmin } from "@/lib/api-auth";
import { resolveCatalogArtistNames } from "@/lib/media-album";
import { showIds, type ShowId } from "@/lib/person-collection-shared";
import { prisma } from "@/lib/prisma";
import { archivedStageMetadata, guideEvidenceUrl, stageSong, stageSongsMatch, validStageDate } from "@/lib/stage-guide";
import { collectArtistAliasesFromTitles, scanBroadcastStagesForSong } from "@/lib/stage-guide-scan";
import { addMissingStagesToArchive, MAX_BULK_STAGE_ADD, type StageAddMode, type StageAddTarget } from "@/lib/stage-guide-add";
import { stagePersonFilter, storeStageConfirmation } from "@/lib/stage-guide-store";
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

export type ScanStagesActionState = { error: string; message: string };

export async function scanMissingStages(_: ScanStagesActionState, data: FormData): Promise<ScanStagesActionState> {
  if (!isAdmin(await getSessionUser())) {
    return { error: "관리자만 방송사 채널을 조회할 수 있습니다.", message: "" };
  }
  const personId = data.get("person");
  const song = stageSong(data.get("song"));
  const rawFrom = String(data.get("from") ?? "").trim();
  const rawTo = String(data.get("to") ?? "").trim();
  const from = rawFrom || undefined;
  const to = rawTo || undefined;
  if (typeof personId !== "string" || !personId) {
    return { error: "가수를 먼저 선택해 주세요.", message: "" };
  }
  if ((from && !validStageDate(from)) || (to && !validStageDate(to)) || (from && to && from > to)) {
    return { error: "조회 기간(시작일~종료일)을 올바르게 입력해 주세요.", message: "" };
  }

  const person = await prisma.person.findUnique({ where: { id: personId, ...stagePersonFilter }, select: { id: true, name: true } });
  if (!person) {
    return { error: "인물 정보를 찾을 수 없습니다.", message: "" };
  }

  const videos = await prisma.media.findMany({
    where: { personId: person.id, deletedAt: null, isHidden: false, type: "VIDEO" },
    select: { title: true, memo: true },
    take: 200,
  });

  const catalogAliases = /[가-힣]/.test(person.name) ? await resolveCatalogArtistNames(person.name).catch(() => []) : [];
  const artistAliases = [
    ...new Set([
      ...collectArtistAliasesFromTitles(person.name, videos.map(v => v.title)),
      ...catalogAliases,
    ]),
  ];
  const songAliases = [
    ...new Set(
      videos
        .map(v => archivedStageMetadata(v, person.name).song)
        .filter((s): s is string => Boolean(s && stageSongsMatch(s, song))),
    ),
  ];

  const rangeLabel = from || to ? ` (${from ?? "처음"} ~ ${to ?? "오늘"})` : "";

  try {
    const result = await scanBroadcastStagesForSong({
      person,
      song,
      from,
      to,
      artistAliases,
      songAliases,
    });
    revalidatePath("/discover/stages");
    if (result.found === 0 && result.failedChannels === result.scannedChannels) {
      return { error: "방송사 채널을 불러오지 못했습니다. yt-dlp 설정이나 네트워크를 확인해 주세요.", message: "" };
    }
    const completed = result.scannedChannels - result.failedChannels;
    const message = result.found > 0
      ? `공식 방송 채널 ${completed}곳을 확인했습니다${rangeLabel}. 새로 저장 ${result.saved}건, 이미 등록 ${result.existing}건, 저장 실패 ${result.failedSaves}건.`
      : `공식 방송 채널 ${completed}곳에서${rangeLabel} ${song || person.name} 본무대를 찾지 못했습니다.`;
    return {
      error: result.failedChannels ? `공식 방송 채널 ${result.failedChannels}곳을 불러오지 못했습니다.` : "",
      message,
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      return { error: "yt-dlp 실행 파일을 찾을 수 없어 방송 채널을 스캔할 수 없습니다.", message: "" };
    }
    return { error: "방송사 채널 스캔 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.", message: "" };
  }
}

export type AddMissingStagesResult = {
  error: string;
  message: string;
  mode?: StageAddMode;
  added: number;
  queued: number;
  skipped: number;
  failed: number;
};

const emptyAddResult = (error = ""): AddMissingStagesResult => ({
  error,
  message: "",
  added: 0,
  queued: 0,
  skipped: 0,
  failed: 0,
});

export async function addMissingStagesAction(data: FormData): Promise<AddMissingStagesResult> {
  const user = await getSessionUser();
  if (!user || !isAdmin(user)) {
    return emptyAddResult("관리자만 영상을 보관함에 추가할 수 있습니다.");
  }

  const personId = data.get("personId");
  const mode = data.get("mode");
  const rawItems = data.get("items");

  if (typeof personId !== "string" || !personId) {
    return emptyAddResult("가수 정보를 확인해 주세요.");
  }
  if (mode !== "download" && mode !== "link") {
    return emptyAddResult("지원하지 않는 추가 방식입니다.");
  }
  if (typeof rawItems !== "string" || !rawItems.trim()) {
    return emptyAddResult("추가할 미보유 영상이 없습니다.");
  }

  let parsedItems: unknown;
  try {
    parsedItems = JSON.parse(rawItems);
  } catch {
    return emptyAddResult("요청 형식이 올바르지 않습니다.");
  }
  if (!Array.isArray(parsedItems) || parsedItems.length === 0) {
    return emptyAddResult("추가할 미보유 영상이 없습니다.");
  }

  const person = await prisma.person.findUnique({ where: { id: personId, ...stagePersonFilter }, select: { id: true, name: true } });
  if (!person) {
    return emptyAddResult("인물 정보를 찾을 수 없습니다.");
  }

  const targets: StageAddTarget[] = parsedItems
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map(item => ({
      url: typeof item.url === "string" ? item.url : "",
      show: item.show as ShowId,
      date: typeof item.date === "string" ? item.date : "",
      song: typeof item.song === "string" ? item.song : "",
    }));

  const summary = await addMissingStagesToArchive({
    person,
    userId: user.id,
    mode,
    targets,
  });

  revalidatePath("/discover/stages");

  const truncatedNote = targets.length > MAX_BULK_STAGE_ADD ? ` (1회 최대 ${MAX_BULK_STAGE_ADD}건까지 처리)` : "";
  const extraParts: string[] = [];
  if (summary.skipped > 0) extraParts.push(`이미 등록·대기 중 ${summary.skipped}건 제외`);
  if (summary.failed > 0) extraParts.push(`실패 ${summary.failed}건`);
  const extra = extraParts.length > 0 ? ` (${extraParts.join(", ")})` : "";

  if (mode === "download") {
    if (summary.queued > 0) {
      return {
        error: "",
        message: `${summary.queued}건을 다운로드 대기열에 추가했습니다.${extra}${truncatedNote}`,
        mode,
        added: summary.added,
        queued: summary.queued,
        skipped: summary.skipped,
        failed: summary.failed,
      };
    }
    if (summary.skipped > 0 && summary.failed === 0) {
      return {
        error: "",
        message: "선택한 영상은 이미 보관함에 있거나 다운로드 대기 중입니다.",
        mode,
        added: 0,
        queued: 0,
        skipped: summary.skipped,
        failed: 0,
      };
    }
    return {
      error: "다운로드 대기열에 추가하지 못했습니다.",
      message: "",
      mode,
      added: summary.added,
      queued: summary.queued,
      skipped: summary.skipped,
      failed: summary.failed,
    };
  }

  if (summary.added > 0) {
    return {
      error: "",
      message: `${summary.added}건을 링크로 보관함에 추가했습니다.${extra}${truncatedNote}`,
      mode,
      added: summary.added,
      queued: summary.queued,
      skipped: summary.skipped,
      failed: summary.failed,
    };
  }
  if (summary.skipped > 0 && summary.failed === 0) {
    return {
      error: "",
      message: "선택한 영상은 이미 보관함에 있거나 다운로드 대기 중입니다.",
      mode,
      added: 0,
      queued: 0,
      skipped: summary.skipped,
      failed: 0,
    };
  }
  return {
    error: "링크로 보관함에 추가하지 못했습니다.",
    message: "",
    mode,
    added: summary.added,
    queued: summary.queued,
    skipped: summary.skipped,
    failed: summary.failed,
  };
}
