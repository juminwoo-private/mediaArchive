// NAS에서 가져온 영상의 정보 채우기 (서버 전용). 채우는 순서:
//  ① 정보 파일: 영상을 받은 서버가 NAS에 남긴 `영상이름.info.json` (인물·태그·메모·시크릿 그대로, lib/media-info-file.ts)
//  ② 보관함에서 배우기: 비어 있는 인물·태그만, 이 서버에서 이미 정리한 영상의 제목과 인물·태그로 만든 규칙 (learnFromLibrary)
//  ③ 파일 이름: 앱이 받은 영상은 `올린날짜_제목_화질_유튜브id_작업번호`라 (lib/downloader.ts baseNameTemplate) 원본 링크·제목·날짜
// 유튜브 제목·썸네일은 가져온 뒤 작업 센터에서 하나씩 받는다 (queueOnlineInfo).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { observeWork } from "@/lib/background-work";
import { fetchQuickLinkMetadata } from "@/lib/external-metadata";
import { fallbackTitleFromUrl } from "@/lib/external-media";
import { mediaInfoPath, PUBLIC_MEDIA_DIR } from "@/lib/media-files";
import { probeFileSystem } from "@/lib/media-storage";
import { canViewMedia } from "@/lib/media-visibility";
import { readInfoFile, type MediaInfoFile } from "@/lib/media-info-file";
import { replaceTags, resolvePersonId } from "@/lib/media-db";
import { recordedDateError } from "@/lib/local-date";
import type { SessionUser } from "@/lib/api-auth";

// 날짜_제목_화질(1080p·audio)_유튜브id(11자)_작업번호(8자리-몇 자리 16진수, 예전 파일은 없을 수 있음)
const ARCHIVED_NAME = /^(\d{4}-\d{2}-\d{2})_(.+)_(?:\d{3,5}p|audio)_([\w-]{11})(?:_[0-9a-f]{8}-[0-9a-f]+)?$/;

export interface ArchivedName {
  /** 파일 이름 그대로 (확장자 뺀 것). 가져올 때 제목이 이것이면 아직 고치지 않은 제목이다 */
  stem: string;
  title: string;
  /** 연도가 잘못된 이름(1111-01-01_…)이면 null */
  recordedAt: string | null;
  videoId: string;
  sourceUrl: string;
}

/** 앱이 받은 영상 파일 이름에서 날짜·제목·유튜브 주소를 읽는다. 모양이 다르면 null */
export function parseArchivedName(filePath: string): ArchivedName | null {
  const stem = path.basename(filePath, path.extname(filePath));
  const match = ARCHIVED_NAME.exec(stem);
  if (!match || Number.isNaN(Date.parse(match[1]))) return null;
  return { stem, title: match[2].trim(), recordedAt: recordedDateError(match[1]) ? null : match[1], videoId: match[3], sourceUrl: `https://www.youtube.com/watch?v=${match[3]}` };
}

type Person = { id: string; name: string };
/** 띄어쓰기·대소문자를 무시하고 비교한다 ("키스 오브 라이프" = "키스오브라이프") */
const compact = (value: string) => value.normalize("NFC").toLowerCase().replace(/\s+/g, "");

/** 제목에 이름이 들어 있는 인물들 (두 글자 이상만) */
function namedPersons(title: string, persons: readonly Person[]) {
  const text = compact(title);
  return persons.filter(person => compact(person.name).length >= 2 && text.includes(compact(person.name)));
}

/** 제목에 등록된 인물 이름이 하나만 있을 때 그 인물. 여럿이면(그룹·멤버 등) 잘못 붙지 않게 비워 둔다 */
export function guessPerson(title: string, persons: readonly Person[]) {
  const hits = namedPersons(title, persons);
  return new Set(hits.map(person => person.id)).size === 1 ? hits[0] : null;
}

// 제목 낱말: 영문 3자 이상·한글 2자 이상. 흔한 영어 낱말은 규칙에서 뺀다 (예: "you"가 아일릿 노래 제목에 자주 나와 아일릿으로 잘못 붙는 것)
const WORD = /[a-z][a-z0-9_]{2,}|[가-힣]{2,}/g;
const COMMON_WORDS = new Set(["you", "the", "and", "for", "with", "feat", "from", "this", "that", "ver", "version", "official", "video", "full", "live", "new"]);
const words = (title: string) => new Set((title.normalize("NFC").toLowerCase().match(WORD) ?? []).filter(word => !COMMON_WORDS.has(word)));
// 규칙: 그 낱말이 든 영상이 2개 이상이고 80% 이상이 같은 인물·태그일 때만
const MIN_SUPPORT = 2;
const MIN_SHARE = 0.8;

export interface LibraryRules {
  person(title: string): Person | null;
  tags(title: string): string[];
}

/** 보관함에서 배운 규칙. 시크릿이 아닌 정리된 영상만 보고, 비어 있는 칸을 채울 때만 쓴다 */
export async function learnFromLibrary(): Promise<LibraryRules> {
  const [rows, persons, allTags] = await Promise.all([
    prisma.media.findMany({ where: { deletedAt: null, isHidden: false }, select: { title: true, personId: true, tags: { select: { tag: { select: { name: true } } } } } }),
    prisma.person.findMany({ select: { id: true, name: true } }),
    prisma.tag.findMany({ select: { name: true } }),
  ]);
  // 낱말마다 "정리된 영상" 중 몇 개에 나왔는지: 인물 규칙은 인물이 있는 영상, 태그 규칙은 태그가 있는 영상만 센다
  // (방금 가져와 아직 비어 있는 영상까지 세면 "직캠" 17/17이 17/24처럼 묽어져 규칙이 사라진다)
  const seenWithPerson = new Map<string, number>();
  const seenWithTags = new Map<string, number>();
  const byPerson = new Map<string, Map<string, number>>();
  const byTag = new Map<string, Map<string, number>>();
  const add = (table: Map<string, Map<string, number>>, word: string, value: string) => {
    const counts = table.get(word) ?? new Map<string, number>();
    counts.set(value, (counts.get(value) ?? 0) + 1);
    table.set(word, counts);
  };
  const bump = (seen: Map<string, number>, word: string) => seen.set(word, (seen.get(word) ?? 0) + 1);
  for (const row of rows) {
    for (const word of words(row.title)) {
      if (row.personId) { bump(seenWithPerson, word); add(byPerson, word, row.personId); }
      if (row.tags.length) { bump(seenWithTags, word); for (const { tag } of row.tags) add(byTag, word, tag.name); }
    }
  }
  /** 그 낱말이 가리키는 값들 (규칙을 넘는 것만) */
  const ruled = (table: Map<string, Map<string, number>>, seen: Map<string, number>, title: string) => {
    const found = new Set<string>();
    for (const word of words(title)) {
      const total = seen.get(word) ?? 0;
      if (total < MIN_SUPPORT) continue;
      for (const [value, count] of table.get(word) ?? []) if (count / total >= MIN_SHARE) found.add(value);
    }
    return found;
  };
  const personById = new Map(persons.map(person => [person.id, person]));
  return {
    person(title) {
      const named = namedPersons(title, persons);
      const namedIds = new Set(named.map(person => person.id));
      if (namedIds.size === 1) return named[0];
      const learned = [...ruled(byPerson, seenWithPerson, title)].filter(id => !namedIds.size || namedIds.has(id));
      // 이름이 여럿 걸리면(베이비몬스터·아사) 보관함에서 같은 낱말이 늘 가리키던 하나를 고르고, 그래도 여럿이면 비운다
      return learned.length === 1 ? personById.get(learned[0]) ?? null : null;
    },
    tags(title) {
      const text = compact(title);
      const named = allTags.map(tag => tag.name).filter(name => compact(name).length >= 2 && text.includes(compact(name)));
      // 더 긴 태그 안에 들어 있는 짧은 태그는 뺀다 ("하츠투하츠"가 맞으면 "하츠투하"는 붙이지 않음)
      const distinct = named.filter(name => !named.some(other => other !== name && compact(other).includes(compact(name))));
      return [...new Set([...distinct, ...ruled(byTag, seenWithTags, title)])];
    },
  };
}

export type InfoSource = "info" | "learned" | "name" | "none";

/** 새로 가져오는 영상에 넣을 정보 (①정보 파일 → ②보관함 규칙 → ③파일 이름) */
export function importInfoFor(filePath: string, info: MediaInfoFile | null, rules: LibraryRules) {
  const named = parseArchivedName(filePath);
  const title = info?.title ?? named?.title ?? path.basename(filePath, path.extname(filePath));
  const learnedPerson = info?.person ? null : rules.person(title);
  const learnedTags = info?.tags?.length ? [] : rules.tags(title);
  const source: InfoSource = info ? "info" : learnedPerson || learnedTags.length ? "learned" : named ? "name" : "none";
  return {
    title,
    sourceUrl: info?.sourceUrl ?? named?.sourceUrl ?? "",
    recordedAt: info?.recordedAt ?? named?.recordedAt ?? null,
    personName: info?.person ?? learnedPerson?.name ?? null,
    tags: info?.tags?.length ? info.tags : learnedTags,
    memo: info?.memo ?? null,
    hidden: info?.hidden ?? false,
    /** 유튜브 제목·썸네일을 뒤에서 받을 수 있는지 (파일 이름에 유튜브 id가 있을 때) */
    online: Boolean(named),
    source,
  };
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

/**
 * NAS에서 가져온 영상 표시 (Settings `IMPORTED:영상id`). 다시 채우기 대상을 이 서버가 받은 영상과 구분하고, 이미 채워 본 영상은 빼둔다.
 * 값: "tried" = 채워 봄(정보 파일 없었음, 다른 서버가 나중에 정보 파일을 남기면 다시 대상), "tried-info" = 정보 파일로 채움
 */
export const importedKey = (id: string) => "IMPORTED:" + id;
export const importedMark = (usedInfo: boolean) => usedInfo ? "tried-info" : "tried";

/**
 * 다시 채울 영상: 가져온 영상(표시가 있거나, 예전 것은 원본 링크가 비었거나 정보 채우기로 받은 썸네일 `/media/파일이름.jpg`) 중
 * 원본 링크·인물·태그가 하나라도 비어 있고, 아직 채워 보지 않았거나 그 뒤에 정보 파일이 생긴 것 (이 사용자에게 보이는 것만)
 */
async function fillableMedia(user: SessionUser) {
  const [rows, marks] = await Promise.all([
    prisma.media.findMany({
      where: { deletedAt: null, NOT: { filePath: "" }, OR: [{ sourceUrl: "" }, { sourceUrl: null }, { personId: null }, { tags: { none: {} } }] },
      select: { id: true, title: true, filePath: true, thumbnailPath: true, sourceUrl: true, recordedAt: true, memo: true, personId: true,
        isHidden: true, deletedAt: true, userId: true, _count: { select: { tags: true } } },
    }),
    prisma.settings.findMany({ where: { key: { startsWith: "IMPORTED:" } }, select: { key: true, value: true } }),
  ]);
  const marked = new Map(marks.map(mark => [mark.key.slice("IMPORTED:".length), mark.value]));
  const candidates = rows.filter(row => {
    if (!canViewMedia(user, row) || marked.get(row.id) === "tried-info") return false;
    const named = parseArchivedName(row.filePath);
    return marked.has(row.id) || (named && (!row.sourceUrl || row.thumbnailPath === `/media/${named.stem}.jpg`));
  });
  // 채워 봤지만 정보 파일이 없던 영상은 그사이 다른 서버가 정보 파일을 남겼을 때만 다시 대상
  const hasInfo = await Promise.all(candidates.map(row => marked.get(row.id) === "tried"
    ? probeFileSystem(fs.promises.access(mediaInfoPath(row.filePath)).then(() => true, () => false)) : Promise.resolve(true)));
  return candidates.filter((_, index) => hasInfo[index]);
}

export async function countFillableMedia(user: SessionUser) {
  if (user.role !== "ADMIN") throw new Error("관리자만 사용할 수 있습니다.");
  return (await fillableMedia(user)).length;
}

/**
 * 가져온 영상 다시 채우기: 비어 있는 칸만 ①정보 파일 → ②보관함 규칙 → ③파일 이름 순서로 채운다.
 * 고친 제목, 이미 넣은 인물·태그·메모는 그대로 두고, 정보 파일에 시크릿으로 적혀 있으면 숨김으로 바꾼다
 */
export async function fillImportedInfo(user: SessionUser) {
  if (user.role !== "ADMIN") throw new Error("관리자만 사용할 수 있습니다.");
  const [rows, rules] = await Promise.all([fillableMedia(user), learnFromLibrary()]);
  const online: string[] = [];
  const counts = { filled: 0, info: 0, learned: 0, persons: 0, tags: 0 };
  for (const row of rows) {
    const named = parseArchivedName(row.filePath);
    const info = await readInfoFile(row.filePath);
    const untouched = row.title === named?.stem || row.title === path.basename(row.filePath, path.extname(row.filePath));
    const title = untouched ? info?.title ?? named?.title ?? row.title : row.title;
    const recordedAt = info?.recordedAt ?? named?.recordedAt;
    const personName = row.personId ? null : info?.person ?? rules.person(title)?.name ?? null;
    const tags = row._count.tags ? [] : info?.tags?.length ? info.tags : rules.tags(title);
    const data = {
      ...(title !== row.title ? { title } : {}),
      ...(!row.sourceUrl && (info?.sourceUrl ?? named?.sourceUrl) ? { sourceUrl: info?.sourceUrl ?? named!.sourceUrl } : {}),
      ...(!row.recordedAt && recordedAt ? { recordedAt: new Date(recordedAt) } : {}),
      ...(!row.memo && info?.memo ? { memo: info.memo } : {}),
      ...(info?.hidden && !row.isHidden ? { isHidden: true } : {}),
    };
    const mark = importedMark(Boolean(info));
    const remember = (tx: Pick<typeof prisma, "settings"> = prisma) =>
      tx.settings.upsert({ where: { key: importedKey(row.id) }, create: { key: importedKey(row.id), value: mark }, update: { value: mark } });
    if (!Object.keys(data).length && !personName && !tags.length) { await remember(); continue; }
    const changed = await prisma.$transaction(async tx => {
      const personId = personName ? await resolvePersonId(tx, personName) : undefined;
      const where = { id: row.id, title: row.title, personId: row.personId };
      const update = { ...data, ...(personId ? { personId } : {}) };
      // 태그만 채울 때는 바꿀 칸이 없어 updateMany가 0개로 답하므로, 그사이 바뀌지 않았는지만 센다
      const result = Object.keys(update).length ? await tx.media.updateMany({ where, data: update }) : { count: await tx.media.count({ where }) };
      if (!result.count) return false;
      if (tags.length) await replaceTags(tx, row.id, tags.join(", "));
      await remember(tx);
      return true;
    });
    if (!changed) continue;
    counts.filled++;
    if (info) counts.info++;
    else if (personName || tags.length) counts.learned++;
    if (personName) counts.persons++;
    if (tags.length) counts.tags++;
    if (named) online.push(row.id);
  }
  queueOnlineInfo(online);
  return counts;
}
