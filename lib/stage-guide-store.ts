import { createHash } from "node:crypto";
import { prisma } from "./prisma";
import { getYouTubeVideoId } from "./media-url";
import { parseCollectionConfig, showIds, type Candidate, type CollectionConfig } from "./person-collection-shared";
import { archivedAppearance, archivedStageMetadata, collectedAppearance, guideEvidenceUrl, stageSong, stageSongKey, stageSongsMatch, validStageDate, type StageAppearance } from "./stage-guide";

const confirmationKey = (personId: string) => `STAGE_CONFIRMATION:${personId}:`;
export const stagePersonFilter = {
  OR: [
    { medias: { none: {} } },
    { medias: { some: { isHidden: false, deletedAt: null } } },
  ],
};
const publicVideo = { isHidden: false, deletedAt: null, type: "VIDEO" };
const videoSelect = { id: true, title: true, memo: true } as const;

function confirmation(value: string): (StageAppearance & { confirmedAt?: string }) | null {
  try {
    const data = JSON.parse(value) as StageAppearance & { confirmedAt?: unknown };
    const song = stageSong(data.song);
    const sourceUrl = guideEvidenceUrl(data.sourceUrl);
    if (song && sourceUrl && showIds.includes(data.show) && validStageDate(data.date)) {
      return {
        show: data.show,
        song,
        date: data.date,
        sourceUrl,
        mediaId: typeof data.mediaId === "string" ? data.mediaId : undefined,
        ...(typeof data.confirmedAt === "string" && Number.isFinite(Date.parse(data.confirmedAt)) ? { confirmedAt: data.confirmedAt } : {}),
      };
    }
  } catch { /* A malformed confirmation can be entered again by an administrator. */ }
  return null;
}

export async function storeStageConfirmation(
  personId: string,
  episode: StageAppearance,
  preserveExisting = false,
): Promise<"saved" | "existing"> {
  const result = await prisma.$transaction(async tx => {
    const person = await tx.person.findUnique({ where: { id: personId, ...stagePersonFilter }, select: { id: true } });
    if (!person) throw new Error("인물을 확인해 주세요.");
    if (episode.mediaId && !await tx.media.findFirst({ where: { ...publicVideo, id: episode.mediaId, personId }, select: { id: true } })) {
      throw new Error("선택한 인물의 공개 보관함 영상 주소를 입력해 주세요.");
    }
    const hash = createHash("sha256").update(JSON.stringify([episode.date, episode.show, stageSongKey(episode.song)])).digest("hex");
    const key = `${confirmationKey(personId)}${hash}`;
    if (preserveExisting) {
      const rows = await tx.settings.findMany({
        where: { key: { startsWith: confirmationKey(personId) } },
        select: { value: true },
      });
      if (rows.some(({ value }) => {
        const existing = confirmation(value);
        return existing?.show === episode.show && existing.date === episode.date
          && stageSongsMatch(existing.song, episode.song);
      })) return "existing";
    }
    const prior = typeof tx.settings.findUnique === "function"
      ? await tx.settings.findUnique({ where: { key }, select: { value: true } }).catch(() => null)
      : null;
    const priorConfirmedAt = prior?.value ? confirmation(prior.value)?.confirmedAt : undefined;
    const value = JSON.stringify({ ...episode, confirmedAt: priorConfirmedAt ?? new Date().toISOString() });
    await tx.settings.upsert({ where: { key }, create: { key, value }, update: { value } });
    return "saved";
  });
  if (result === "saved" && !episode.mediaId) {
    void import("./web-push").then(m => m.triggerWebPushDigestsForArtist(personId, "stage-missing")).catch(() => {});
  }
  return result;
}

async function collectionEvidence(personId: string) {
  const tables = await prisma.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type='table'
    AND name IN ('PersonCollectionRule', 'PersonCollectionItem')`;
  if (tables.length !== 2) return { config: null, reviews: [] };
  const [rule] = await prisma.$queryRaw<{ config: string }[]>`SELECT config FROM PersonCollectionRule WHERE personId=${personId}`;
  if (!rule) return { config: null, reviews: [] };
  let config: CollectionConfig;
  try {
    config = parseCollectionConfig(JSON.parse(rule.config));
  } catch {
    return { config: null, reviews: [] };
  }
  const reviews = await prisma.$queryRaw<{ videoId: string; payload: string }[]>`SELECT videoId, payload FROM PersonCollectionItem
    WHERE personId=${personId} AND status='review' AND CASE WHEN json_valid(payload) THEN json_type(payload, '$.stage')='text' ELSE 0 END
    ORDER BY actionAt DESC, videoId`;
  return { config, reviews };
}

export async function loadStageGuide(person: { id: string; name: string }, includeCollectionReview = false) {
  const [archive, manual, { config, reviews }] = await Promise.all([
    prisma.media.findMany({ where: { ...publicVideo, personId: person.id }, select: videoSelect, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    prisma.settings.findMany({ where: { key: { startsWith: confirmationKey(person.id) } }, select: { value: true } }),
    includeCollectionReview ? collectionEvidence(person.id) : { config: null, reviews: [] },
  ]);
  const verified = reviews.flatMap(({ videoId, payload }) => {
    if (!config || !/^[\w-]{11}$/.test(videoId)) return [];
    const episode = collectedAppearance(JSON.parse(payload) as Candidate, config, person.name);
    return episode ? [{ videoId, episode }] : [];
  });
  const confirmed = manual.flatMap(({ value }) => {
    const episode = confirmation(value);
    return episode ? [episode] : [];
  });
  const appearances = archive.flatMap(media => {
    const episode = archivedAppearance(media, person.name);
    return episode ? [episode] : [];
  });
  const ids = [...new Set([
    ...verified.map(({ videoId }) => videoId),
    ...confirmed.map(({ sourceUrl }) => getYouTubeVideoId(sourceUrl!)).filter(id => id !== null),
  ])];
  const matches = new Map<string, { publicId?: string; restricted?: boolean }>();
  // Search exact YouTube IDs after the database narrows common URL formats.
  for (let offset = 0; offset < ids.length; offset += 100) {
    const group = new Set(ids.slice(offset, offset + 100));
    const rows = await prisma.media.findMany({
      where: { type: "VIDEO", OR: [...group].map(id => ({ sourceUrl: { contains: id } })) },
      select: { id: true, sourceUrl: true, isHidden: true, deletedAt: true },
      orderBy: { id: "asc" },
    });
    for (const row of rows) {
      const id = row.sourceUrl ? getYouTubeVideoId(row.sourceUrl) : null;
      if (!id || !group.has(id)) continue;
      const match = matches.get(id) ?? {};
      if (row.deletedAt || row.isHidden) match.restricted = true;
      else match.publicId ??= row.id;
      matches.set(id, match);
    }
  }
  const publicIds = new Set(archive.map(media => media.id));
  for (const episode of confirmed) {
    if (episode.mediaId && !publicIds.has(episode.mediaId)) continue;
    const videoId = episode.sourceUrl ? getYouTubeVideoId(episode.sourceUrl) : null;
    const match = videoId ? matches.get(videoId) : undefined;
    if (!episode.mediaId && !match?.publicId && match?.restricted) continue;
    appearances.push({ ...episode, mediaId: episode.mediaId ?? match?.publicId });
  }
  for (const { videoId, episode } of verified) {
    const match = matches.get(videoId);
    if (match?.restricted && !match.publicId) continue;
    appearances.push({ ...episode, mediaId: match?.publicId, sourceUrl: `https://www.youtube.com/watch?v=${videoId}` });
  }
  const videos = archive.map(({ id, title, memo }) => ({
    id, title, ...archivedStageMetadata({ title, memo }, person.name),
  }));
  return { appearances, criteria: config?.stage, videos };
}
