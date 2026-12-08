import fs from "node:fs";
import { prisma } from "@/lib/prisma";
import { autoSubtitleStatePath, findSubtitleFiles } from "@/lib/media-files";
import { readImportedSubtitles } from "@/lib/imported-subtitles";
import { parseLyrics } from "@/lib/lyrics";
import { visibleMediaWhere } from "@/lib/media-visibility";
import type { SessionUser } from "@/lib/api-auth";

let ready: Promise<void> | undefined;
async function ensureIndex() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "SubtitleCueIndex" (mediaId TEXT NOT NULL, cueId TEXT NOT NULL, startSec REAL NOT NULL, original TEXT NOT NULL, translation TEXT NOT NULL, searchText TEXT NOT NULL, PRIMARY KEY(mediaId,cueId))');
    await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "SubtitleIndexMeta" (mediaId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)');
    await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS "SubtitleCueIndex_mediaId" ON "SubtitleCueIndex"(mediaId)');
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}

export async function indexMediaSubtitles(media: { id: string; filePath: string }) {
  await ensureIndex();
  const stored = await readImportedSubtitles(media.id);
  const byNumber = new Set(stored.map(track => `und-import${track.number}`));
  const stateFile = media.filePath ? autoSubtitleStatePath(media.filePath) : null;
  const files = [
    ...(stateFile ? [stateFile] : []),
    ...findSubtitleFiles(media.filePath).filter(s => !s.lang.endsWith("-auto") && !byNumber.has(s.lang)).map(s => s.fullPath),
  ].filter(file => fs.existsSync(file));
  const fingerprint = files.map(file => { const stat = fs.statSync(file); return `${file}:${stat.size}:${stat.mtimeMs}`; }).concat(stored.map(track => `import:${track.number}`)).join("|");
  const previous = (await prisma.$queryRawUnsafe<{ fingerprint: string }[]>('SELECT fingerprint FROM "SubtitleIndexMeta" WHERE mediaId=?', media.id))[0];
  if (previous?.fingerprint === fingerprint) return;
  const cues: { id: string; start: number; original: string; translation: string }[] = [];
  for (const file of files) {
    if (fs.statSync(file).size > 10 * 1024 ** 2) continue;
    try {
      if (file === stateFile) {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        for (const c of data.cues || []) if (Number.isFinite(c.start) && typeof c.text === "string") cues.push({ id: `auto:${c.id}`, start: c.start, original: c.text, translation: typeof c.ko === "string" ? c.ko : "" });
      } else {
        const data = parseLyrics(fs.readFileSync(file, "utf8"));
        data.cues.forEach((c, i) => cues.push({ id: `${file}:${i}`, start: c.start, original: c.text, translation: "" }));
      }
    } catch { /* 손상된 자막 하나가 전체 검색을 막지 않게 한다. */ }
  }
  for (const track of stored) {
    const parsed = parseLyrics(track.vtt);
    parsed.cues.forEach((cue, index) => cues.push({ id: `import:${track.number}:${index}`, start: cue.start, original: cue.text, translation: "" }));
  }
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('DELETE FROM "SubtitleCueIndex" WHERE mediaId=?', media.id);
    for (const cue of cues) await tx.$executeRawUnsafe('INSERT OR REPLACE INTO "SubtitleCueIndex" (mediaId,cueId,startSec,original,translation,searchText) VALUES (?,?,?,?,?,?)', media.id, cue.id, cue.start, cue.original, cue.translation, `${cue.original} ${cue.translation}`.normalize("NFC").toLowerCase());
    await tx.$executeRawUnsafe('INSERT INTO "SubtitleIndexMeta" (mediaId,fingerprint) VALUES (?,?) ON CONFLICT(mediaId) DO UPDATE SET fingerprint=excluded.fingerprint', media.id, fingerprint);
  }, { timeout: 30_000 });
}

export async function searchSubtitles(query: string, user: SessionUser | null, page = 0) {
  const q = query.trim().normalize("NFC").toLowerCase();
  if (q.length < 2 || q.length > 120) throw new Error("대사는 2~120자로 검색하세요");
  const media = await prisma.media.findMany({ where: visibleMediaWhere(user), select: { id: true, filePath: true } });
  for (const m of media) await indexMediaSubtitles(m);
  await ensureIndex();
  const like = "%" + q.replace(/[\\%_]/g, c => "\\" + c) + "%";
  const privacy = !user?.secretMode ? 'm.isHidden=0' : user.role === "ADMIN" ? '1=1' : '(m.isHidden=0 OR m.userId=?)';
  const args = user?.secretMode && user.role !== "ADMIN" ? [like, user.id] : [like];
  const where = `m.deletedAt IS NULL AND s.searchText LIKE ? ESCAPE '\\' AND ${privacy}`;
  const rows = await prisma.$queryRawUnsafe<{ mediaId: string; title: string; startSec: number; original: string; translation: string }[]>(`SELECT s.mediaId,m.title,s.startSec,s.original,s.translation FROM "SubtitleCueIndex" s JOIN "Media" m ON m.id=s.mediaId WHERE ${where} ORDER BY m.createdAt DESC,s.startSec LIMIT 20 OFFSET ?`, ...args, page * 20);
  const total = Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) n FROM "SubtitleCueIndex" s JOIN "Media" m ON m.id=s.mediaId WHERE ${where}`, ...args))[0].n);
  return { results: rows, total, page, pageSize: 20 };
}
