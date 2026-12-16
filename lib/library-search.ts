import { prisma } from "@/lib/prisma";
import { searchKeys } from "@/lib/korean-search";

const SEARCH_INDEX_VERSION = "ko-v1";
let ready: Promise<void> | undefined;
let refreshing: Promise<void> | undefined;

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

export async function refreshLibrarySearch() {
  await ensureSearchSchema();
  // 동시 검색은 색인 갱신을 공유해 SQLite 쓰기 경쟁을 피한다.
  refreshing ??= (async () => {
    for (;;) {
      const count = await prisma.$transaction(async tx => {
        const dirty = await tx.$queryRawUnsafe<{ mediaId: string }[]>('SELECT mediaId FROM "LibrarySearchDirty" LIMIT 200');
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
      if (!count) break;
    }
  })().finally(() => { refreshing = undefined; });
  await refreshing;
}
