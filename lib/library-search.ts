import { prisma } from "@/lib/prisma";
import { searchKeys } from "@/lib/korean-search";

const SEARCH_INDEX_VERSION = "ko-v1";
const FOREGROUND_BATCH_SIZE = 200;
const DEFAULT_IDLE_BATCH_SIZE = 40;
const DEFAULT_IDLE_DELAY_MS = 120;
const DEFAULT_IDLE_YIELD_MS = 40;

let ready: Promise<void> | undefined;
let refreshing: Promise<void> | undefined;
let activeBatch: Promise<number> | undefined;
let warmupTimer: ReturnType<typeof setTimeout> | undefined;
let warmupStopped = false;

function hasRawSqlSupport() {
  return typeof (prisma as { $executeRawUnsafe?: unknown }).$executeRawUnsafe === "function";
}

function clearWarmupTimer() {
  if (warmupTimer) {
    clearTimeout(warmupTimer);
    warmupTimer = undefined;
  }
}

/** 원본 값은 유지하고, 검색할 필드만 NFC·소문자로 색인한다. */
async function ensureSearchSchema() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "LibrarySearchField" (mediaId TEXT NOT NULL, slot INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(mediaId,slot), FOREIGN KEY(mediaId) REFERENCES "Media"(id) ON DELETE CASCADE)');
    await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "LibrarySearchDirty" (mediaId TEXT PRIMARY KEY NOT NULL)');
    // DB 트리거로 모든 수정 경로(일괄 편집·분류 병합·챕터·다시 받기)를 추적한다.
    const triggers = [
      ["media_insert", "AFTER INSERT ON Media", "INSERT OR IGNORE INTO LibrarySearchDirty VALUES (NEW.id);"],
      ["media_update", "AFTER UPDATE OF title,memo,personId ON Media", "INSERT OR IGNORE INTO LibrarySearchDirty VALUES (NEW.id);"],
      ["media_delete", "AFTER DELETE ON Media", "DELETE FROM LibrarySearchField WHERE mediaId=OLD.id; DELETE FROM LibrarySearchDirty WHERE mediaId=OLD.id;"],
      ["person_update", "AFTER UPDATE OF name ON Person", "INSERT OR IGNORE INTO LibrarySearchDirty SELECT id FROM Media WHERE personId=NEW.id;"],
      ["tag_update", "AFTER UPDATE OF name ON Tag", "INSERT OR IGNORE INTO LibrarySearchDirty SELECT mediaId FROM MediaTag WHERE tagId=NEW.id;"],
      ...["MediaTag", "MediaMarker"].flatMap(table => [
        [`${table}_insert`, `AFTER INSERT ON ${table}`, "INSERT OR IGNORE INTO LibrarySearchDirty VALUES (NEW.mediaId);"],
        [`${table}_update`, `AFTER UPDATE ON ${table}`, "INSERT OR IGNORE INTO LibrarySearchDirty VALUES (OLD.mediaId); INSERT OR IGNORE INTO LibrarySearchDirty VALUES (NEW.mediaId);"],
        [`${table}_delete`, `AFTER DELETE ON ${table}`, "INSERT OR IGNORE INTO LibrarySearchDirty SELECT id FROM Media WHERE id=OLD.mediaId;"],
      ]),
    ];
    for (const [name, event, body] of triggers) await prisma.$executeRawUnsafe(`CREATE TRIGGER IF NOT EXISTS "library_search_${name}" ${event} BEGIN ${body} END`);
    await prisma.$executeRaw`INSERT OR IGNORE INTO "LibrarySearchDirty"
      SELECT id FROM "Media" WHERE NOT EXISTS (
        SELECT 1 FROM "LibrarySearchField" WHERE mediaId="Media".id AND slot=-2 AND text=${SEARCH_INDEX_VERSION}
      )`;
  })().catch(error => { ready = undefined; throw error; });
  await ready;
}

async function processDirtyBatch(limit: number): Promise<number> {
  const safeLimit = Math.max(1, Math.min(FOREGROUND_BATCH_SIZE, Math.floor(limit)));
  return prisma.$transaction(async tx => {
    const dirty = await tx.$queryRaw<{ mediaId: string }[]>`SELECT mediaId FROM "LibrarySearchDirty" LIMIT ${safeLimit}`;
    if (!dirty.length) return 0;
    const ids = dirty.map(row => row.mediaId);
    const media = await tx.media.findMany({ where: { id: { in: ids } }, select: {
      id: true, title: true, memo: true, person: { select: { name: true } },
      tags: { select: { tag: { select: { name: true } } } }, markers: { select: { label: true } },
    } });
    await tx.librarySearchField.deleteMany({ where: { mediaId: { in: ids } } });
    const data = media.flatMap(m => {
      const fields = [m.title, m.memo ?? "", m.person?.name ?? "", ...m.tags.map(t => t.tag.name), ...m.markers.map(marker => marker.label)];
      const keys = fields.flatMap(searchKeys);
      const literal = [...new Set(keys.filter(key => key.kind === "text").map(key => key.text))];
      const variants = [...new Set(keys.filter(key => key.kind !== "text").map(key => key.kind + ":" + key.text))];
      return [
        { mediaId: m.id, slot: -2, text: SEARCH_INDEX_VERSION },
        ...literal.map((text, slot) => ({ mediaId: m.id, slot, text })),
        ...variants.map((text, slot) => ({ mediaId: m.id, slot: -3 - slot, text })),
      ];
    });
    if (data.length) await tx.librarySearchField.createMany({ data });
    await tx.librarySearchDirty.deleteMany({ where: { mediaId: { in: ids } } });
    return dirty.length;
  }, { timeout: 30_000 });
}

function runSerializedBatch(limit: number): Promise<number> {
  const tracked: Promise<number> = processDirtyBatch(limit).finally(() => {
    if (activeBatch === tracked) activeBatch = undefined;
  });
  activeBatch = tracked;
  return tracked;
}

export async function refreshLibrarySearch() {
  clearWarmupTimer();
  await ensureSearchSchema();
  // 동시 검색은 색인 갱신을 공유해 SQLite 쓰기 경쟁을 피한다.
  refreshing ??= (async () => {
    if (activeBatch) await activeBatch.catch(() => 0);
    for (;;) {
      const count = await runSerializedBatch(FOREGROUND_BATCH_SIZE);
      if (!count) break;
    }
  })().finally(() => { refreshing = undefined; });
  await refreshing;
}

/** 대량 등록·편집 후 유휴 시간에 색인 변경분을 작은 묶음으로 분산 처리한다. */
export function scheduleLibrarySearchWarmup(options?: {
  batchSize?: number;
  delayMs?: number;
  yieldMs?: number;
}): void {
  if (!hasRawSqlSupport()) return;
  const batchSize = Math.max(1, Math.min(FOREGROUND_BATCH_SIZE, Math.floor(options?.batchSize ?? DEFAULT_IDLE_BATCH_SIZE)));
  const delayMs = Math.max(0, Math.floor(options?.delayMs ?? DEFAULT_IDLE_DELAY_MS));
  const yieldMs = Math.max(0, Math.floor(options?.yieldMs ?? DEFAULT_IDLE_YIELD_MS));
  warmupStopped = false;
  if (warmupTimer || refreshing || activeBatch) return;

  const scheduleNext = (waitMs: number) => {
    if (warmupStopped || warmupTimer || refreshing || activeBatch) return;
    warmupTimer = setTimeout(() => {
      warmupTimer = undefined;
      void runWarmupStep();
    }, waitMs);
    warmupTimer.unref?.();
  };

  const runWarmupStep = async () => {
    if (warmupStopped || refreshing || activeBatch) return;
    let processed = 0;
    try {
      await ensureSearchSchema();
      if (warmupStopped || refreshing || activeBatch) return;
      processed = await runSerializedBatch(batchSize);
    } catch {
      // 다음 검색 또는 재시작 시 남은 변경분을 다시 처리한다.
      return;
    }
    if (processed >= batchSize && !warmupStopped && !refreshing) {
      scheduleNext(yieldMs);
    }
  };

  scheduleNext(delayMs);
}

export function stopLibrarySearchWarmup(): void {
  warmupStopped = true;
  clearWarmupTimer();
}
