import { createHash } from "node:crypto";
import type { SessionUser } from "@/lib/api-auth";
import { followedArtistIds } from "@/lib/artist-follow";
import { koreanDay } from "@/lib/person-collection-shared";
import { prisma } from "@/lib/prisma";
import { validateExternalMediaUrl } from "@/lib/url-safety";
import { createVapidAuthHeader, encryptWebPushPayload } from "@/lib/web-push-crypto";
import { getWorkCenterFeed, type WorkCenterNewsItem } from "@/lib/work-center-feed";

export const WEB_PUSH_KINDS = ["artist-new", "stage-missing"] as const;
export type WebPushNewsKind = (typeof WEB_PUSH_KINDS)[number];

export interface WebPushPreferences {
  enabled: boolean;
  artistIds: string[];
  kinds: WebPushNewsKind[];
  lastSentDay: string | null;
  sentEventIds: string[];
}

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
  createdAt: string;
}

export interface WebPushServerConfig {
  configured: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
}

export type PushTransportResult = { status: number };
export type PushTransport = (request: {
  endpoint: string;
  headers: Record<string, string>;
  body: Buffer;
}) => Promise<PushTransportResult>;

const PREFS_PREFIX = "WEB_PUSH_PREFS:";
const SUBS_PREFIX = "WEB_PUSH_SUBS:";
const MAX_SENT_EVENT_IDS = 300;
const MAX_SUBS_PER_USER = 10;

const prefsKey = (userId: string) => `${PREFS_PREFIX}${userId}`;
const subsKey = (userId: string) => `${SUBS_PREFIX}${userId}`;
const endpointId = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 16);

export const DEFAULT_WEB_PUSH_PREFS: WebPushPreferences = {
  enabled: false,
  artistIds: [],
  kinds: ["artist-new", "stage-missing"],
  lastSentDay: null,
  sentEventIds: [],
};

export function getWebPushServerConfig(): WebPushServerConfig {
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim() || null;
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim() || null;
  const subject = process.env.WEB_PUSH_SUBJECT?.trim() || "mailto:admin@localhost";
  const configured = Boolean(publicKey && privateKey);
  return { configured, publicKey: configured ? publicKey : null, privateKey: configured ? privateKey : null, subject };
}

function normalizePrefs(raw: unknown): WebPushPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_WEB_PUSH_PREFS };
  const obj = raw as Partial<WebPushPreferences>;
  const artistIds = Array.isArray(obj.artistIds)
    ? [...new Set(obj.artistIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
    : [];
  const kinds = Array.isArray(obj.kinds)
    ? [...new Set(obj.kinds.filter((k): k is WebPushNewsKind => (WEB_PUSH_KINDS as readonly string[]).includes(k)))]
    : [...DEFAULT_WEB_PUSH_PREFS.kinds];
  const sentEventIds = Array.isArray(obj.sentEventIds)
    ? obj.sentEventIds.filter((id): id is string => typeof id === "string" && id.length > 0).slice(-MAX_SENT_EVENT_IDS)
    : [];
  return {
    enabled: obj.enabled === true,
    artistIds,
    kinds,
    lastSentDay: typeof obj.lastSentDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.lastSentDay) ? obj.lastSentDay : null,
    sentEventIds,
  };
}

export async function getWebPushPrefs(userId: string): Promise<WebPushPreferences> {
  const row = await prisma.settings.findUnique({ where: { key: prefsKey(userId) }, select: { value: true } });
  if (!row?.value) return { ...DEFAULT_WEB_PUSH_PREFS };
  try {
    return normalizePrefs(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_WEB_PUSH_PREFS };
  }
}

export async function saveWebPushPrefs(
  userId: string,
  input: { enabled?: boolean; artistIds?: string[]; kinds?: WebPushNewsKind[] },
): Promise<WebPushPreferences> {
  const current = await getWebPushPrefs(userId);
  const next = normalizePrefs({
    ...current,
    ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
    ...(Array.isArray(input.artistIds) ? { artistIds: input.artistIds } : {}),
    ...(Array.isArray(input.kinds) ? { kinds: input.kinds } : {}),
  });
  await prisma.settings.upsert({
    where: { key: prefsKey(userId) },
    create: { key: prefsKey(userId), value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

function parseSubscriptions(raw: string | undefined): StoredPushSubscription[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is StoredPushSubscription => Boolean(
      item &&
      typeof item === "object" &&
      typeof item.id === "string" &&
      typeof item.endpoint === "string" &&
      typeof item.p256dh === "string" &&
      typeof item.auth === "string",
    ));
  } catch {
    return [];
  }
}

export function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string") return false;
  const trimmed = endpoint.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  const checked = validateExternalMediaUrl(trimmed, { httpsOnly: true });
  if (!checked.ok) return false;
  try {
    const parsed = new URL(checked.url);
    return !parsed.port || parsed.port === "443";
  } catch {
    return false;
  }
}

export async function listPushSubscriptions(userId: string): Promise<StoredPushSubscription[]> {
  const row = await prisma.settings.findUnique({ where: { key: subsKey(userId) }, select: { value: true } });
  return parseSubscriptions(row?.value);
}

async function savePushSubscriptions(userId: string, subs: StoredPushSubscription[]) {
  const trimmed = subs.slice(-MAX_SUBS_PER_USER);
  await prisma.settings.upsert({
    where: { key: subsKey(userId) },
    create: { key: subsKey(userId), value: JSON.stringify(trimmed) },
    update: { value: JSON.stringify(trimmed) },
  });
}

/**
 * 기기 구독을 저장한다. 같은 endpoint가 다른 사용자 계정에 남아 있으면 제거해
 * 계정 전환 시 이전 사용자의 소식이 섞이지 않게 보장한다.
 */
export async function upsertPushSubscription(
  userId: string,
  input: { endpoint: string; p256dh: string; auth: string; deviceLabel?: string; now?: Date },
): Promise<StoredPushSubscription | null> {
  if (!isValidPushEndpoint(input.endpoint)) return null;
  const p256dhBuf = Buffer.from(input.p256dh ?? "", "base64url");
  const authBuf = Buffer.from(input.auth ?? "", "base64url");
  if (p256dhBuf.length !== 65 || p256dhBuf[0] !== 0x04 || authBuf.length !== 16) return null;

  // 다른 계정에 등록된 동일 기기(endpoint) 정리
  const allSubRows = await prisma.settings.findMany({
    where: { key: { startsWith: SUBS_PREFIX } },
    select: { key: true, value: true },
  });
  for (const row of allSubRows) {
    if (row.key === subsKey(userId)) continue;
    const existingOther = parseSubscriptions(row.value);
    const filteredOther = existingOther.filter(sub => sub.endpoint !== input.endpoint);
    if (filteredOther.length !== existingOther.length) {
      await prisma.settings.upsert({
        where: { key: row.key },
        create: { key: row.key, value: JSON.stringify(filteredOther) },
        update: { value: JSON.stringify(filteredOther) },
      });
    }
  }

  const now = input.now ?? new Date();
  const current = await listPushSubscriptions(userId);
  const sub: StoredPushSubscription = {
    id: endpointId(input.endpoint),
    endpoint: input.endpoint,
    p256dh: input.p256dh,
    auth: input.auth,
    deviceLabel: (input.deviceLabel ?? "브라우저 기기").trim().slice(0, 60) || "브라우저 기기",
    createdAt: now.toISOString(),
  };
  const next = [...current.filter(item => item.endpoint !== input.endpoint), sub];
  await savePushSubscriptions(userId, next);
  return sub;
}

export async function removePushSubscription(userId: string, endpoint?: string | null): Promise<number> {
  const current = await listPushSubscriptions(userId);
  if (!endpoint) {
    if (current.length > 0) await savePushSubscriptions(userId, []);
    return current.length;
  }
  const next = current.filter(item => item.endpoint !== endpoint);
  const removed = current.length - next.length;
  if (removed > 0) await savePushSubscriptions(userId, next);
  return removed;
}

function defaultTransport(): PushTransport {
  return async ({ endpoint, headers, body }) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: new Uint8Array(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status };
  };
}

function matchesSelectedArtist(
  item: Pick<WorkCenterNewsItem, "id" | "href" | "artistId">,
  selectedArtistIds: Set<string>,
): boolean {
  if (item.artistId) {
    return selectedArtistIds.has(item.artistId);
  }
  if (item.id.startsWith("artist-new:") || item.id.startsWith("stage-missing:")) {
    const artistId = item.id.split(":")[1];
    if (artistId) return selectedArtistIds.has(artistId);
  }
  if (item.href.startsWith("/persons/")) {
    const artistId = decodeURIComponent(item.href.slice("/persons/".length).split(/[?#]/)[0]);
    return selectedArtistIds.has(artistId);
  }
  if (item.href.startsWith("/discover/stages")) {
    const qs = item.href.split("?")[1] ?? "";
    const artistId = new URLSearchParams(qs).get("person") ?? "";
    return selectedArtistIds.has(artistId);
  }
  return false;
}

export async function sendWebPushDigestForUser(
  user: SessionUser,
  options?: { now?: Date; transport?: PushTransport; config?: WebPushServerConfig },
): Promise<{
  status: "sent" | "failed" | "disabled" | "rate_limited" | "no_subscriptions" | "no_events" | "unconfigured";
  delivered: number;
  expiredRemoved: number;
}> {
  const config = options?.config ?? getWebPushServerConfig();
  if (!config.configured || !config.publicKey || !config.privateKey) {
    return { status: "unconfigured", delivered: 0, expiredRemoved: 0 };
  }

  const now = options?.now ?? new Date();
  const prefs = await getWebPushPrefs(user.id);
  if (!prefs.enabled || !prefs.kinds.length || !prefs.artistIds.length) {
    return { status: "disabled", delivered: 0, expiredRemoved: 0 };
  }

  const today = koreanDay(now.getTime());
  if (prefs.lastSentDay === today) {
    return { status: "rate_limited", delivered: 0, expiredRemoved: 0 };
  }

  const subs = await listPushSubscriptions(user.id);
  if (!subs.length) {
    return { status: "no_subscriptions", delivered: 0, expiredRemoved: 0 };
  }

  // 발송 직전 현재 팔로우 상태와 선택 가수 교집합을 재확인한다.
  const currentFollowed = new Set(await followedArtistIds(user.id));
  const allowedArtistIds = new Set(prefs.artistIds.filter(id => currentFollowed.has(id)));
  if (!allowedArtistIds.size) {
    return { status: "no_events", delivered: 0, expiredRemoved: 0 };
  }

  const feed = await getWorkCenterFeed({ ...user, secretMode: false }, now);
  const sentSet = new Set(prefs.sentEventIds);
  const pendingEvents = feed.items.filter(item =>
    item.unread &&
    !sentSet.has(item.id) &&
    (prefs.kinds as readonly string[]).includes(item.kind) &&
    matchesSelectedArtist(item, allowedArtistIds),
  );

  if (!pendingEvents.length) {
    return { status: "no_events", delivered: 0, expiredRemoved: 0 };
  }

  // 잠금 화면에는 영상 제목이나 민감한 세부 내용이 드러나지 않는 일반 요약만 전송한다.
  const singleHref = pendingEvents.length === 1 ? pendingEvents[0].href : "/";
  const targetUrl = singleHref.startsWith("/") && !singleHref.startsWith("//") ? singleHref : "/";
  const payload = JSON.stringify({
    title: "Media Archive 새 소식",
    body: pendingEvents.length === 1
      ? "관심 가수의 새 소식 1건이 도착했습니다."
      : `관심 가수의 새 소식 ${pendingEvents.length}건이 도착했습니다.`,
    url: targetUrl,
  });

  const send = options?.transport ?? defaultTransport();
  let delivered = 0;
  const expiredEndpoints = new Set<string>();

  for (const sub of subs) {
    try {
      const vapid = createVapidAuthHeader({
        endpoint: sub.endpoint,
        subject: config.subject,
        publicKey: config.publicKey,
        privateKey: config.privateKey,
      });
      const encryptedBody = encryptWebPushPayload(payload, sub.p256dh, sub.auth);
      const res = await send({
        endpoint: sub.endpoint,
        headers: {
          Authorization: vapid.authorization,
          "Crypto-Key": vapid.cryptoKey,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: "86400",
        },
        body: encryptedBody,
      });
      if (res.status >= 200 && res.status < 300) {
        delivered += 1;
      } else if (res.status === 404 || res.status === 410) {
        expiredEndpoints.add(sub.endpoint);
      }
    } catch { /* 단건 실패 시 다른 기기 발송 계속 */ }
  }

  if (expiredEndpoints.size > 0) {
    await savePushSubscriptions(user.id, subs.filter(sub => !expiredEndpoints.has(sub.endpoint)));
  }

  if (delivered > 0) {
    const nextSent = [...prefs.sentEventIds, ...pendingEvents.map(item => item.id)].slice(-MAX_SENT_EVENT_IDS);
    const updatedPrefs: WebPushPreferences = {
      ...prefs,
      lastSentDay: today,
      sentEventIds: nextSent,
    };
    await prisma.settings.upsert({
      where: { key: prefsKey(user.id) },
      create: { key: prefsKey(user.id), value: JSON.stringify(updatedPrefs) },
      update: { value: JSON.stringify(updatedPrefs) },
    });
  }

  return {
    status: delivered > 0 ? "sent" : "failed",
    delivered,
    expiredRemoved: expiredEndpoints.size,
  };
}

/**
 * 특정 가수의 새 소식/미보유 무대가 발생했을 때 해당 가수와 알림 종류를 구독 중인
 * 사용자들에게 웹 푸시 다이제스트를 발송한다(하루 최대 1회, 비시크릿 모드 기준).
 */
export async function triggerWebPushDigestsForArtist(
  artistId: string,
  kind: WebPushNewsKind,
  options?: { now?: Date; transport?: PushTransport; config?: WebPushServerConfig },
): Promise<{ attempted: number; sent: number }> {
  const cleanArtistId = artistId.trim();
  if (!cleanArtistId) return { attempted: 0, sent: 0 };

  const config = options?.config ?? getWebPushServerConfig();
  if (!config.configured || !config.publicKey || !config.privateKey) {
    return { attempted: 0, sent: 0 };
  }

  const now = options?.now ?? new Date();
  const today = koreanDay(now.getTime());
  const rows = await prisma.settings.findMany({
    where: { key: { startsWith: PREFS_PREFIX } },
    select: { key: true, value: true },
  });

  const targetUserIds: string[] = [];
  for (const row of rows) {
    const userId = row.key.slice(PREFS_PREFIX.length);
    if (!userId) continue;
    try {
      const prefs = normalizePrefs(JSON.parse(row.value));
      if (!prefs.enabled) continue;
      if (prefs.lastSentDay === today) continue;
      if (!prefs.kinds.includes(kind)) continue;
      if (!prefs.artistIds.includes(cleanArtistId)) continue;
      targetUserIds.push(userId);
    } catch { /* ignore malformed row */ }
  }

  if (!targetUserIds.length) return { attempted: 0, sent: 0 };

  const users = await prisma.user.findMany({
    where: { id: { in: targetUserIds } },
    select: { id: true, username: true, role: true },
  });

  let attempted = 0;
  let sent = 0;
  for (const u of users) {
    attempted += 1;
    try {
      const res = await sendWebPushDigestForUser(
        { id: u.id, username: u.username, role: u.role, secretMode: false },
        { now, transport: options?.transport, config },
      );
      if (res.status === "sent" && res.delivered > 0) sent += 1;
    } catch { /* 개별 사용자 발송 실패가 다른 사용자를 막지 않게 함 */ }
  }

  return { attempted, sent };
}
