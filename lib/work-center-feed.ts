import { createHash } from "node:crypto";
import type { SessionUser } from "@/lib/api-auth";
import { ensureArtistFollowMetaBaseline, followedArtistIds } from "@/lib/artist-follow";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { showIds, type ShowId } from "@/lib/person-collection-shared";
import { prisma } from "@/lib/prisma";
import { guideEvidenceUrl, pickPreferredStageSong, stageSong, stageSongsMatch, stageWeeks, validStageDate, type StageAppearance } from "@/lib/stage-guide";
import { loadStageGuide, stagePersonFilter } from "@/lib/stage-guide-store";

export type WorkCenterNewsKind = "artist-new" | "stage-missing" | "collection-review";

export interface WorkCenterNewsItem {
  id: string;
  kind: WorkCenterNewsKind;
  title: string;
  detail: string;
  href: string;
  time: number;
  unread: boolean;
  count: number;
  artistId?: string;
}

export interface WorkCenterFeedResult {
  items: WorkCenterNewsItem[];
  unreadCount: number;
}

const READ_KEY_PREFIX = "WORK_CENTER_FEED_READ:";
const MAX_READ_IDS = 300;
const NEWS_WINDOW_DAYS = 30;
const confirmationKey = (personId: string) => `STAGE_CONFIRMATION:${personId}:`;

const readKey = (userId: string) => `${READ_KEY_PREFIX}${userId}`;

function parseConfirmedStage(value: string): (StageAppearance & { confirmedAt?: string }) | null {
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
        ...(typeof data.confirmedAt === "string" && Number.isFinite(Date.parse(data.confirmedAt))
          ? { confirmedAt: data.confirmedAt }
          : {}),
      };
    }
  } catch { /* ignore malformed row */ }
  return null;
}

export async function getWorkCenterFeedReadIds(userId: string): Promise<string[]> {
  const row = await prisma.settings.findUnique({ where: { key: readKey(userId) }, select: { value: true } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value) as { readIds?: unknown } | null;
    if (!Array.isArray(parsed?.readIds)) return [];
    return parsed.readIds.filter((id): id is string => typeof id === "string" && id.length > 0).slice(-MAX_READ_IDS);
  } catch {
    return [];
  }
}

export async function markWorkCenterFeedRead(userId: string, ids: readonly string[]): Promise<string[]> {
  const clean = ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map(id => id.trim());
  const existing = await getWorkCenterFeedReadIds(userId);
  const merged = [...existing.filter(id => !clean.includes(id)), ...clean].slice(-MAX_READ_IDS);
  const key = readKey(userId);
  const value = JSON.stringify({ readIds: merged });
  await prisma.settings.upsert({ where: { key }, create: { key, value }, update: { value } });
  return merged;
}

async function listPendingReviewNotifications(nowMs: number): Promise<Omit<WorkCenterNewsItem, "unread">[]> {
  try {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT name FROM sqlite_master WHERE type='table' AND name IN ('PersonCollectionRule', 'PersonCollectionItem')
    `;
    if (tables.length !== 2) return [];
    const rows = await prisma.$queryRaw<{ personId: string; waiting: bigint | number; latestActionAt: string | null }[]>`
      SELECT i."personId" AS "personId", COUNT(*) AS "waiting", MAX(i."actionAt") AS "latestActionAt"
      FROM "PersonCollectionItem" i
      INNER JOIN "PersonCollectionRule" r ON r."personId" = i."personId"
      WHERE i."status" = 'review'
        AND (
          coalesce(json_extract(nullif(i."payload", ''), '$.override'), 0) = 1
          OR (
            (
              coalesce(json_extract(r."config", '$.format'), 'all') = 'all'
              OR json_extract(nullif(i."payload", ''), '$.format') = json_extract(r."config", '$.format')
            )
            AND (
              json_extract(r."config", '$.stage') IS NULL
              OR (
                json_extract(nullif(i."payload", ''), '$.stage') IS NOT NULL
                AND json_extract(nullif(i."payload", ''), '$.stageFilter') = json_extract(r."config", '$.stage')
              )
            )
          )
        )
      GROUP BY i."personId"
    `;
    const activeRows = rows
      .map(row => ({
        personId: row.personId,
        waiting: Number(row.waiting),
        latestActionAt: row.latestActionAt ?? "",
      }))
      .filter(row => row.waiting > 0);
    if (!activeRows.length) return [];

    const personIds = activeRows.map(r => r.personId);
    const people = await prisma.person.findMany({
      where: { id: { in: personIds }, ...stagePersonFilter },
      select: { id: true, name: true },
    });
    const personNames = new Map(people.map(p => [p.id, p.name]));

    return activeRows
      .filter(row => personNames.has(row.personId))
      .map(row => {
        const name = personNames.get(row.personId) ?? "아티스트";
        const parsedTime = row.latestActionAt ? Date.parse(row.latestActionAt) : NaN;
        const time = Number.isFinite(parsedTime) ? parsedTime : nowMs;
        return {
          id: `collection-review:${row.personId}:${row.latestActionAt}:${row.waiting}`,
          kind: "collection-review",
          title: `${name} · 자동 수집 검토 ${row.waiting}건`,
          detail: "관리자 검토 대기 중인 새 무대 후보가 있습니다.",
          href: `/manage?collection=${encodeURIComponent(row.personId)}`,
          time,
          count: row.waiting,
          artistId: row.personId,
        };
      });
  } catch {
    return [];
  }
}

export async function getWorkCenterFeed(user: SessionUser, now = new Date()): Promise<WorkCenterFeedResult> {
  const followedIds = await followedArtistIds(user.id);
  const nowMs = now.getTime();
  const minWindowMs = nowMs - NEWS_WINDOW_DAYS * 86_400_000;
  const isAdmin = user.role === "ADMIN";
  const items: Omit<WorkCenterNewsItem, "unread">[] = [];

  if (followedIds.length > 0) {
    const [followMeta, followedPersons] = await Promise.all([
      ensureArtistFollowMetaBaseline(user.id, followedIds, now.toISOString()),
      prisma.person.findMany({
        where: { id: { in: followedIds }, ...stagePersonFilter },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      }),
    ]);

    const visibleWhere = visibleMediaWhere(user);

    // 1. 관심 가수별 새 영상 (구독 시각 이후 + 최근 30일 이내, 가수별로 1개 알림으로 묶음)
    const artistVideoResults = await Promise.all(
      followedPersons.map(async person => {
        const baselineMs = Math.max(minWindowMs, Date.parse(followMeta[person.id] ?? now.toISOString()) || nowMs);
        const since = new Date(baselineMs);
        const where = { personId: person.id, type: "VIDEO", createdAt: { gt: since }, AND: visibleWhere };
        const [count, videos] = await Promise.all([
          prisma.media.count({ where }),
          prisma.media.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            take: 2,
            select: { id: true, title: true, createdAt: true },
          }),
        ]);
        return { person, count, videos };
      }),
    );

    for (const { person, count, videos } of artistVideoResults) {
      if (count <= 0 || !videos.length) continue;
      const latest = videos[0];
      const titlePreview = count === 1 ? latest.title : `${latest.title} 외 ${count - 1}건`;
      const encodedId = encodeURIComponent(latest.id);
      const href = count === 1
        ? `/play/${encodedId}`
        : `/play/${encodedId}?person=${encodeURIComponent(person.name)}`;
      items.push({
        id: `artist-new:${person.id}:${latest.id}`,
        kind: "artist-new",
        title: `${person.name} 새 영상 ${count}건`,
        detail: titlePreview,
        href,
        time: new Date(latest.createdAt).getTime(),
        count,
        artistId: person.id,
      });
    }

    // 2. 관심 가수의 새로 확인된 미보유 무대 (보유 전환·숨김·삭제 시 도감 재검사로 자동 제외)
    const stageMissingResults = await Promise.all(
      followedPersons.map(async person => {
        const baselineMs = Math.max(minWindowMs, Date.parse(followMeta[person.id] ?? now.toISOString()) || nowMs);
        const confirmationRows = await prisma.settings.findMany({
          where: { key: { startsWith: confirmationKey(person.id) } },
          select: { value: true },
        });
        const recentConfirmations = confirmationRows
          .map(row => parseConfirmedStage(row.value))
          .filter((ep): ep is StageAppearance & { confirmedAt: string } => Boolean(ep?.confirmedAt && Date.parse(ep.confirmedAt) > baselineMs));

        if (!recentConfirmations.length) return [];

        const { appearances } = await loadStageGuide(person, false);
        const weeks = stageWeeks(appearances, "");
        const currentMissingByKey = new Map<string, { show: ShowId; song: string; date: string }>();
        for (const week of weeks) {
          for (const show of showIds) {
            for (const cell of week.cells[show] ?? []) {
              if (cell.status !== "missing") continue;
              currentMissingByKey.set(`${show}:${cell.date}:${cell.song.toLowerCase()}`, {
                show,
                song: cell.song,
                date: cell.date,
              });
            }
          }
        }

        const matchedMissing: { show: ShowId; song: string; date: string; confirmedAtMs: number }[] = [];
        for (const conf of recentConfirmations) {
          const confirmedAtMs = Date.parse(conf.confirmedAt);
          for (const miss of currentMissingByKey.values()) {
            if (miss.show === conf.show && miss.date === conf.date && stageSongsMatch(miss.song, conf.song)) {
              matchedMissing.push({ ...miss, confirmedAtMs });
              break;
            }
          }
        }
        if (!matchedMissing.length) return [];

        const songGroups: { songs: string[]; entries: typeof matchedMissing }[] = [];
        for (const entry of matchedMissing) {
          const group = songGroups.find(g => g.songs.some(s => stageSongsMatch(s, entry.song)));
          if (group) {
            if (!group.songs.includes(entry.song)) group.songs.push(entry.song);
            group.entries.push(entry);
          } else {
            songGroups.push({ songs: [entry.song], entries: [entry] });
          }
        }

        return songGroups.map(group => {
          const preferredSong = pickPreferredStageSong(group.songs);
          const sortedDates = [...new Set(group.entries.map(e => e.date))].sort();
          const latestTime = Math.max(...group.entries.map(e => e.confirmedAtMs));
          const uniqueKeys = [...new Set(group.entries.map(e => `${e.show}:${e.date}:${e.song}`))].sort();
          const fingerprint = createHash("sha256").update(JSON.stringify([person.id, ...uniqueKeys])).digest("hex").slice(0, 16);
          const qs = new URLSearchParams({
            person: person.id,
            song: preferredSong,
            missing: "1",
          });
          if (sortedDates.length > 0) {
            qs.set("from", sortedDates[0]);
            qs.set("to", sortedDates[sortedDates.length - 1]);
          }
          return {
            id: `stage-missing:${person.id}:${fingerprint}`,
            kind: "stage-missing" as const,
            title: `${person.name} · '${preferredSong}' 미보유 무대 ${uniqueKeys.length}건`,
            detail: "무대 도감에서 새로 확인된 미보유 방송 무대를 바로 확인하세요.",
            href: `/discover/stages?${qs}`,
            time: latestTime,
            count: uniqueKeys.length,
            artistId: person.id,
          };
        });
      }),
    );

    for (const groupItems of stageMissingResults) {
      items.push(...groupItems);
    }
  }

  // 3. 자동 수집 검토 (관리자 전용)
  if (isAdmin) {
    const reviewItems = await listPendingReviewNotifications(nowMs);
    items.push(...reviewItems);
  }

  items.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
  const readSet = new Set(await getWorkCenterFeedReadIds(user.id));
  const feedItems: WorkCenterNewsItem[] = items.map(item => ({
    ...item,
    unread: !readSet.has(item.id),
  }));

  return {
    items: feedItems,
    unreadCount: feedItems.filter(item => item.unread).length,
  };
}
