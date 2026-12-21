// NAS에서 가져온 영상의 정보 채우기 (서버 전용).
// 앱이 받은 영상은 파일 이름이 `올린날짜_제목_화질_유튜브id_작업번호`라 (lib/downloader.ts baseNameTemplate)
// 다른 PC의 서버가 받은 영상을 가져와도 원본 링크·제목·날짜를 되살릴 수 있다.
// 파일 이름에서 바로 알 수 있는 것은 등록할 때 넣고, 유튜브 제목·썸네일은 뒤에서 하나씩 받는다.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { observeWork } from "@/lib/background-work";
import { fetchQuickLinkMetadata } from "@/lib/external-metadata";
import { fallbackTitleFromUrl } from "@/lib/external-media";
import { PUBLIC_MEDIA_DIR } from "@/lib/media-files";
import { canViewMedia } from "@/lib/media-visibility";
import type { SessionUser } from "@/lib/api-auth";

// 날짜_제목_화질(1080p·audio)_유튜브id(11자)_작업번호(8자리-몇 자리 16진수, 예전 파일은 없을 수 있음)
const ARCHIVED_NAME = /^(\d{4}-\d{2}-\d{2})_(.+)_(?:\d{3,5}p|audio)_([\w-]{11})(?:_[0-9a-f]{8}-[0-9a-f]+)?$/;

export interface ArchivedName {
  /** 파일 이름 그대로 (확장자 뺀 것). 가져올 때 제목이 이것이면 아직 고치지 않은 제목이다 */
  stem: string;
  title: string;
  recordedAt: string;
  videoId: string;
  sourceUrl: string;
}

/** 앱이 받은 영상 파일 이름에서 날짜·제목·유튜브 주소를 읽는다. 모양이 다르면 null */
export function parseArchivedName(filePath: string): ArchivedName | null {
  const stem = path.basename(filePath, path.extname(filePath));
  const match = ARCHIVED_NAME.exec(stem);
  if (!match || Number.isNaN(Date.parse(match[1]))) return null;
  return { stem, title: match[2].trim(), recordedAt: match[1], videoId: match[3], sourceUrl: `https://www.youtube.com/watch?v=${match[3]}` };
}

/** 제목에 등록된 인물 이름이 하나만 있을 때 그 인물. 여럿이면(그룹·멤버 등) 잘못 붙지 않게 비워 둔다 */
export function guessPerson(title: string, persons: readonly { id: string; name: string }[]) {
  const text = title.normalize("NFC").toLowerCase();
  const hits = persons.filter(person => {
    const name = person.name.normalize("NFC").trim().toLowerCase();
    return name.length >= 2 && text.includes(name);
  });
  return new Set(hits.map(person => person.id)).size === 1 ? hits[0] : null;
}

/** 등록할 때 넣을 정보 (파일 이름에서 바로 알 수 있는 것만) */
export function infoFromFileName(filePath: string, persons: readonly { id: string; name: string }[]) {
  const parsed = parseArchivedName(filePath);
  if (!parsed) return null;
  return { ...parsed, person: guessPerson(parsed.title, persons) };
}

const THUMB_TIMEOUT_MS = 10_000;

/** 유튜브 썸네일을 이 서버의 사진 폴더에 저장한다 (가장 큰 것부터, 없으면 기본 크기). 실패하면 null → 카드는 영상 장면으로 표지를 만든다 */
async function saveYoutubeThumbnail(videoId: string, stem: string): Promise<string | null> {
  for (const size of ["maxresdefault", "hqdefault"]) {
    try {
      const response = await fetch(`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${size}.jpg`, { signal: AbortSignal.timeout(THUMB_TIMEOUT_MS) });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) continue;
      const image = Buffer.from(await response.arrayBuffer());
      if (!image.length) continue;
      const name = `${stem}.jpg`;
      await fs.promises.mkdir(PUBLIC_MEDIA_DIR, { recursive: true });
      await fs.promises.writeFile(path.join(PUBLIC_MEDIA_DIR, name), image);
      return `/media/${name}`;
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * 유튜브에서 정확한 제목과 썸네일을 받아 채운다. 그사이 사용자가 고친 제목·썸네일은 덮어쓰지 않는다 (조건부 update).
 * 한 번에 한 영상씩 차례로 (유튜브에 몰아서 묻지 않게)
 */
const globalInfo = globalThis as unknown as { __importInfoChain?: Promise<void> };
export function queueOnlineInfo(ids: readonly string[]) {
  if (!ids.length) return;
  const run = () => observeWork(`import-info:${randomUUID()}`, `영상 정보 채우기 (${ids.length}개)`, async () => {
    for (const id of ids) {
      const media = await prisma.media.findUnique({ where: { id }, select: { id: true, title: true, filePath: true, thumbnailPath: true, sourceUrl: true } });
      const parsed = media?.filePath ? parseArchivedName(media.filePath) : null;
      if (!media || !parsed || media.sourceUrl !== parsed.sourceUrl) continue;
      const meta = await fetchQuickLinkMetadata(parsed.sourceUrl).catch(() => null);
      // oEmbed가 실패하면 제목 대신 주소에서 만든 이름(fallbackTitleFromUrl)을 돌려주므로, 그때는 유튜브 제목을 받은 것으로 보지 않는다
      if (meta?.title && meta.title !== fallbackTitleFromUrl(parsed.sourceUrl) && [parsed.stem, parsed.title].includes(media.title)) {
        await prisma.media.updateMany({ where: { id, title: media.title }, data: { title: meta.title } });
      }
      if (!media.thumbnailPath) {
        const thumbnail = await saveYoutubeThumbnail(parsed.videoId, parsed.stem);
        if (thumbnail) await prisma.media.updateMany({ where: { id, thumbnailPath: null }, data: { thumbnailPath: thumbnail } });
      }
    }
  });
  globalInfo.__importInfoChain = (globalInfo.__importInfoChain ?? Promise.resolve()).then(run).catch(error => {
    console.error("[import-info]", error instanceof Error ? error.message : error);
  });
}

/** 가져온 영상 중 원본 링크가 비어 있고 파일 이름에서 정보를 되살릴 수 있는 것 (이 사용자에게 보이는 것만) */
async function fillableMedia(user: SessionUser) {
  const rows = await prisma.media.findMany({
    where: { deletedAt: null, OR: [{ sourceUrl: "" }, { sourceUrl: null }], NOT: { filePath: "" } },
    select: { id: true, title: true, filePath: true, recordedAt: true, personId: true, isHidden: true, deletedAt: true, userId: true },
  });
  return rows.filter(row => canViewMedia(user, row) && parseArchivedName(row.filePath));
}

export async function countFillableMedia(user: SessionUser) {
  if (user.role !== "ADMIN") throw new Error("관리자만 사용할 수 있습니다.");
  return (await fillableMedia(user)).length;
}

/** 예전에 가져온 영상의 정보 채우기: 원본 링크·날짜·인물은 바로, 유튜브 제목·썸네일은 뒤에서. 고친 제목·인물은 그대로 둔다 */
export async function fillImportedInfo(user: SessionUser) {
  if (user.role !== "ADMIN") throw new Error("관리자만 사용할 수 있습니다.");
  const [rows, persons] = await Promise.all([fillableMedia(user), prisma.person.findMany({ select: { id: true, name: true } })]);
  const filled: string[] = [];
  let personsFound = 0;
  for (const row of rows) {
    const info = infoFromFileName(row.filePath, persons);
    if (!info) continue;
    const untouched = row.title === info.stem;
    const person = row.personId ? null : info.person;
    const result = await prisma.media.updateMany({
      where: { id: row.id, title: row.title, OR: [{ sourceUrl: "" }, { sourceUrl: null }] },
      data: {
        sourceUrl: info.sourceUrl,
        ...(untouched ? { title: info.title } : {}),
        ...(row.recordedAt ? {} : { recordedAt: new Date(info.recordedAt) }),
        ...(person ? { personId: person.id } : {}),
      },
    });
    if (!result.count) continue;
    filled.push(row.id);
    if (person) personsFound++;
  }
  queueOnlineInfo(filled);
  return { filled: filled.length, persons: personsFound };
}
