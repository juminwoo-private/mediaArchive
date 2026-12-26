import { createHash, randomBytes } from "node:crypto";
import type { SessionUser } from "@/lib/api-auth";
import { libraryItemDbSelect, toLibraryItem } from "@/lib/library-query";
import { canViewMedia, visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";
import { pickStageNextRecommendations, type StageNextRecommendation } from "@/lib/stage-next";

/**
 * 관리형 공유 링크 정책:
 * 1. 발급 권한: 로그인한 사용자 누구나 공개(비숨김·미삭제) 영상에 한해 관리형 토큰 링크(/s/[token])를 발급할 수 있다.
 *    시크릿(숨김) 영상과 삭제(휴지통) 영상은 관리자/시크릿 모드 여부와 무관하게 발급을 거부한다.
 * 2. 해제 권한: 발급자 본인 또는 ADMIN만 공유 링크를 해제할 수 있다.
 * 3. 기존 주소 호환: 기존 공개 장면 주소(/v/[id], /play/[id])는 호환성을 위해 별도 유지된다.
 *    따라서 관리형 링크를 만료/해제하더라도 기존 공개 주소 자체의 접근이 자동으로 차단되지는 않음을 UI에 안내한다.
 */

export const SHARE_LINK_PREFIX = "SHARE_LINK:";
export const SHARE_LINK_MEDIA_INDEX_PREFIX = "SHARE_LINK_MEDIA:";
export const SHARE_EXPIRY_OPTIONS = ["24h", "7d", "30d", "none"] as const;
export type ShareExpiryOption = (typeof SHARE_EXPIRY_OPTIONS)[number];

export interface ManagedShareLinkRecord {
  id: string;
  tokenHash: string;
  mediaId: string;
  issuerId: string;
  startSec: number;
  allowRelated: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ManagedShareLinkView {
  id: string;
  mediaId: string;
  issuerId: string;
  startSec: number;
  allowRelated: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  active: boolean;
}

const EXPIRY_MS: Record<ShareExpiryOption, number | null> = {
  "24h": 24 * 3_600_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
  none: null,
};

export const shareLinkKey = (tokenHash: string) => `${SHARE_LINK_PREFIX}${tokenHash}`;
export const shareLinkMediaKey = (mediaId: string) => `${SHARE_LINK_MEDIA_INDEX_PREFIX}${mediaId}`;

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isValidShareTokenFormat(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(token);
}

export function isShareRecordActive(record: ManagedShareLinkRecord, now = new Date()): boolean {
  if (record.revokedAt) return false;
  if (record.expiresAt) {
    const exp = Date.parse(record.expiresAt);
    if (!Number.isFinite(exp) || exp <= now.getTime()) return false;
  }
  return true;
}

function parseRecord(raw: string): ManagedShareLinkRecord | null {
  try {
    const data = JSON.parse(raw) as Partial<ManagedShareLinkRecord> | null;
    if (
      !data ||
      typeof data.id !== "string" ||
      typeof data.tokenHash !== "string" ||
      typeof data.mediaId !== "string" ||
      typeof data.issuerId !== "string"
    ) {
      return null;
    }
    return {
      id: data.id,
      tokenHash: data.tokenHash,
      mediaId: data.mediaId,
      issuerId: data.issuerId,
      startSec: typeof data.startSec === "number" && Number.isFinite(data.startSec) && data.startSec >= 0 ? Math.floor(data.startSec) : 0,
      allowRelated: Boolean(data.allowRelated),
      expiresAt: typeof data.expiresAt === "string" ? data.expiresAt : null,
      revokedAt: typeof data.revokedAt === "string" ? data.revokedAt : null,
      createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export function toShareLinkView(record: ManagedShareLinkRecord, now = new Date()): ManagedShareLinkView {
  return {
    id: record.id,
    mediaId: record.mediaId,
    issuerId: record.issuerId,
    startSec: record.startSec,
    allowRelated: record.allowRelated,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt,
    createdAt: record.createdAt,
    active: isShareRecordActive(record, now),
  };
}

export async function createManagedShareLink(
  user: SessionUser,
  input: {
    mediaId: string;
    startSec?: number;
    allowRelated?: boolean;
    expiresIn?: ShareExpiryOption;
    now?: Date;
  },
): Promise<{ status: "ok"; token: string; path: string; link: ManagedShareLinkView } | { status: "not_found" | "hidden" }> {
  const media = await prisma.media.findUnique({
    where: { id: input.mediaId },
    select: { id: true, type: true, isHidden: true, deletedAt: true, userId: true },
  });
  if (!media || media.deletedAt || media.type !== "VIDEO" || !canViewMedia(user, media)) {
    return { status: "not_found" };
  }
  // 시크릿 영상 권한은 공유 링크 수신자에게 절대 전달하지 않는다.
  if (media.isHidden) {
    return { status: "hidden" };
  }

  const now = input.now ?? new Date();
  const expiryKey: ShareExpiryOption = input.expiresIn && Object.hasOwn(EXPIRY_MS, input.expiresIn) ? input.expiresIn : "7d";
  const ttlMs = EXPIRY_MS[expiryKey];
  const expiresAt = ttlMs === null ? null : new Date(now.getTime() + ttlMs).toISOString();
  const token = randomBytes(24).toString("base64url");
  const tokenHash = hashShareToken(token);
  const startSec = typeof input.startSec === "number" && Number.isFinite(input.startSec) && input.startSec >= 0
    ? Math.floor(input.startSec)
    : 0;

  const record: ManagedShareLinkRecord = {
    id: tokenHash.slice(0, 16),
    tokenHash,
    mediaId: media.id,
    issuerId: user.id,
    startSec,
    allowRelated: Boolean(input.allowRelated),
    expiresAt,
    revokedAt: null,
    createdAt: now.toISOString(),
  };

  const MAX_INDEX_LINKS = 30;
  async function runTx<T>(work: (db: Pick<typeof prisma, "settings">) => Promise<T>): Promise<T> {
    return typeof prisma.$transaction === "function"
      ? prisma.$transaction(async tx => work(tx))
      : work(prisma);
  }

  await runTx(async db => {
    await db.settings.upsert({
      where: { key: shareLinkKey(tokenHash) },
      create: { key: shareLinkKey(tokenHash), value: JSON.stringify(record) },
      update: { value: JSON.stringify(record) },
    });

    // 영상별 빠른 목록 조회를 위해 tokenHash 인덱스를 원자적으로 갱신하고,
    // 상한(30개)을 넘겨 탈락하는 활성 링크는 유령 접근을 막기 위해 명시적으로 해제한다.
    const indexKey = shareLinkMediaKey(media.id);
    const indexRow = await db.settings.findUnique({ where: { key: indexKey }, select: { value: true } });
    let hashes: string[] = [];
    if (indexRow?.value) {
      try {
        const parsed = JSON.parse(indexRow.value);
        if (Array.isArray(parsed)) hashes = parsed.filter((x): x is string => typeof x === "string");
      } catch { /* ignore */ }
    }
    const existingHashes = hashes.filter(h => h !== tokenHash);
    let keptHashes = [tokenHash, ...existingHashes];
    if (keptHashes.length > MAX_INDEX_LINKS) {
      const existingRows = await db.settings.findMany({
        where: { key: { in: existingHashes.map(shareLinkKey) } },
        select: { value: true },
      });
      const recByHash = new Map<string, ManagedShareLinkRecord>();
      for (const row of existingRows) {
        const rec = parseRecord(row.value);
        if (rec) recByHash.set(rec.tokenHash, rec);
      }
      const activeExisting = existingHashes.filter(h => {
        const rec = recByHash.get(h);
        return Boolean(rec && isShareRecordActive(rec, now));
      });
      const inactiveExisting = existingHashes.filter(h => !activeExisting.includes(h));
      const prioritized = [tokenHash, ...activeExisting, ...inactiveExisting];
      keptHashes = prioritized.slice(0, MAX_INDEX_LINKS);
      const evicted = prioritized.slice(MAX_INDEX_LINKS);
      for (const hash of evicted) {
        const rec = recByHash.get(hash);
        if (rec && isShareRecordActive(rec, now)) {
          const revoked: ManagedShareLinkRecord = { ...rec, revokedAt: now.toISOString() };
          await db.settings.upsert({
            where: { key: shareLinkKey(hash) },
            create: { key: shareLinkKey(hash), value: JSON.stringify(revoked) },
            update: { value: JSON.stringify(revoked) },
          });
        }
      }
    }
    await db.settings.upsert({
      where: { key: indexKey },
      create: { key: indexKey, value: JSON.stringify(keptHashes) },
      update: { value: JSON.stringify(keptHashes) },
    });
  });

  return {
    status: "ok",
    token,
    path: `/s/${encodeURIComponent(token)}`,
    link: toShareLinkView(record, now),
  };
}

export async function listManagedShareLinks(user: SessionUser, mediaId: string, now = new Date()): Promise<ManagedShareLinkView[]> {
  const indexRow = await prisma.settings.findUnique({
    where: { key: shareLinkMediaKey(mediaId) },
    select: { value: true },
  });
  if (!indexRow?.value) return [];
  let hashes: string[] = [];
  try {
    const parsed = JSON.parse(indexRow.value);
    if (Array.isArray(parsed)) hashes = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return [];
  }
  if (!hashes.length) return [];

  const rows = await prisma.settings.findMany({
    where: { key: { in: hashes.map(shareLinkKey) } },
    select: { value: true },
  });
  const isAdminUser = user.role === "ADMIN";
  return rows
    .map(row => parseRecord(row.value))
    .filter((rec): rec is ManagedShareLinkRecord => Boolean(rec && rec.mediaId === mediaId && (isAdminUser || rec.issuerId === user.id)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(rec => toShareLinkView(rec, now));
}

export async function revokeManagedShareLink(
  user: SessionUser,
  id: string,
  mediaId?: string,
  now = new Date(),
): Promise<"revoked" | "not_found" | "forbidden"> {
  if (!/^[a-f0-9]{16}$/.test(id)) return "not_found";
  const rows = await prisma.settings.findMany({
    where: { key: { startsWith: `${SHARE_LINK_PREFIX}${id}` } },
    select: { key: true, value: true },
  });
  const match = rows
    .map(row => ({ key: row.key, record: parseRecord(row.value) }))
    .find(item => item.record && item.record.id === id && (!mediaId || item.record.mediaId === mediaId));
  if (!match?.record) return "not_found";

  if (user.role !== "ADMIN" && match.record.issuerId !== user.id) {
    return "forbidden";
  }

  const updated: ManagedShareLinkRecord = {
    ...match.record,
    revokedAt: match.record.revokedAt ?? now.toISOString(),
  };
  await prisma.settings.upsert({
    where: { key: match.key },
    create: { key: match.key, value: JSON.stringify(updated) },
    update: { value: JSON.stringify(updated) },
  });
  return "revoked";
}

export async function resolveActiveShareLink(token: string, now = new Date()) {
  if (!isValidShareTokenFormat(token)) return null;
  const tokenHash = hashShareToken(token);
  const row = await prisma.settings.findUnique({
    where: { key: shareLinkKey(tokenHash) },
    select: { value: true },
  });
  if (!row?.value) return null;
  const record = parseRecord(row.value);
  if (!record || !isShareRecordActive(record, now)) return null;

  // 조회마다 대상 영상의 공개/삭제 상태를 재검증 (시크릿·삭제 영상 노출 차단)
  const media = await prisma.media.findFirst({
    where: {
      id: record.mediaId,
      AND: visibleMediaWhere(null),
      type: "VIDEO",
    },
    include: {
      person: { select: { id: true, name: true, profileImage: true } },
      tags: { include: { tag: true } },
    },
  });
  if (!media) return null;

  return { record, media };
}

export async function loadShareRelatedVideos(
  media: {
    id: string;
    title: string;
    memo: string | null;
    sourceUrl: string | null;
    thumbnailPath: string | null;
    recordedAt: Date | null;
    createdAt: Date;
    personId: string | null;
    person: { id: string; name: string } | null;
    tags: { tagId: string; tag: { name: string } }[];
  },
  allowRelated: boolean,
): Promise<StageNextRecommendation[]> {
  // 관련 영상 노출이 허용되지 않았으면 어떤 후보도 조회·반환하지 않는다.
  if (!allowRelated) return [];
  const publicWhere = visibleMediaWhere(null);
  const tagIds = media.tags.map(t => t.tagId);
  const conditions = [
    ...(media.personId ? [{ personId: media.personId }] : []),
    ...(tagIds.length ? [{ tags: { some: { tagId: { in: tagIds } } } }] : []),
  ];
  if (!conditions.length) return [];

  const rows = await prisma.media.findMany({
    where: {
      AND: [
        publicWhere,
        { id: { not: media.id }, type: "VIDEO", OR: conditions },
      ],
    },
    orderBy: [{ recordedAt: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    take: 24,
    select: libraryItemDbSelect,
  });
  const candidates = rows.map(toLibraryItem);
  return pickStageNextRecommendations(media, candidates, 3);
}
