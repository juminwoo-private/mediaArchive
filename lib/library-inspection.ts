import fs from "node:fs/promises";
import sharp from "sharp";
import type { Prisma } from "@prisma/client";
import type { SessionUser } from "@/lib/api-auth";
import type { HealthIssue, HealthItem, HealthResult, StorageDashboard } from "@/lib/library-inspection-shared";
import { inspectCoverage, manifestKey } from "@/lib/media-backup-coverage";
import { getMediaBackupStatus } from "@/lib/media-backup-service";
import { mediaFileInspector } from "@/lib/media-file-state";
import { resolveMediaPath } from "@/lib/media-files";
import { downloadDirectory, getDownloadStorageStatus, probeFileSystem } from "@/lib/media-storage";
import { getThumbnailSrc } from "@/lib/media-url";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";

const BATCH_SIZE = 24;
const PROBE_CONCURRENCY = 6;
const THUMB_PREFIX_BYTES = 128 * 1024;
const linked: Prisma.MediaWhereInput = { OR: [
  { filePath: "" },
  { filePath: { startsWith: "http://" } },
  { filePath: { startsWith: "https://" } },
] };

export async function getStorageDashboard(user: SessionUser): Promise<StorageDashboard> {
  const visible = visibleMediaWhere(user);
  const stored = { AND: [visible, { NOT: linked }] };
  const audio = { type: "VIDEO", OR: [".mp3", ".m4a", ".ogg", ".opus", ".flac", ".wav", ".aac"].map(endsWith => ({ filePath: { endsWith } })) };
  const [folder, groups, links, backup, music] = await Promise.all([
    downloadDirectory(),
    prisma.media.groupBy({ by: ["type"], where: stored, _count: { _all: true, fileSize: true }, _sum: { fileSize: true } }),
    prisma.media.count({ where: { AND: [visible, linked] } }),
    getMediaBackupStatus(),
    prisma.media.aggregate({ where: { AND: [stored, audio] }, _count: { _all: true, fileSize: true }, _sum: { fileSize: true } }),
  ]);
  return {
    folder,
    connection: await getDownloadStorageStatus(folder),
    media: {
      video: (groups.find(group => group.type === "VIDEO")?._count._all ?? 0) - music._count._all,
      audio: music._count._all,
      audioBytes: music._sum.fileSize ?? 0,
      videoBytes: (groups.find(group => group.type === "VIDEO")?._sum.fileSize ?? 0) - (music._sum.fileSize ?? 0),
      imageBytes: groups.find(group => group.type === "IMAGE")?._sum.fileSize ?? 0,
      image: groups.find(group => group.type === "IMAGE")?._count._all ?? 0,
      link: links,
      recordedBytes: groups.reduce((bytes, group) => bytes + (group._sum.fileSize ?? 0), 0),
      unknownSizes: groups.reduce((count, group) => count + group._count._all - group._count.fileSize, 0),
    },
    backup: { configured: Boolean(backup.destination), running: backup.running, lastSuccess: backup.lastSuccess, error: Boolean(backup.error) },
  };
}

async function readPrefix(filename: string, limit: number, requireComplete = false) {
  // 파일 검사만 실행한다. 크기를 제한하고 일반 파일만 읽는다.
  const entry = await fs.lstat(filename);
  if (!entry.isFile() || (requireComplete && entry.size > limit)) return null;
  const file = await fs.open(filename, "r");
  try {
    const buffer = Buffer.alloc(Math.min(entry.size, limit));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return !requireComplete || offset === buffer.length ? buffer.subarray(0, offset) : null;
  } finally {
    await file.close();
  }
}

const select = {
  id: true, title: true, type: true, thumbnailPath: true, fileSize: true, filePath: true, sourceUrl: true,
  personId: true, _count: { select: { tags: true } },
} satisfies Prisma.MediaSelect;
type Row = Prisma.MediaGetPayload<{ select: typeof select }>;

async function duplicateCandidates(rows: Row[], visible: Prisma.MediaWhereInput) {
  const paths = [...new Set(rows.map(row => row.filePath).filter(value => value.trim() && !/^https?:\/\//i.test(value)))];
  const urls = [...new Set(rows.flatMap(row => row.sourceUrl?.trim() ? [row.sourceUrl] : []))];
  const [pathGroups, urlGroups] = await Promise.all([
    paths.length ? prisma.media.groupBy({ by: ["filePath"], where: { AND: [visible, { filePath: { in: paths } }] }, _count: { _all: true } }) : [],
    urls.length ? prisma.media.groupBy({ by: ["sourceUrl"], where: { AND: [visible, { sourceUrl: { in: urls } }] }, _count: { _all: true } }) : [],
  ]);
  return { paths: new Set(pathGroups.filter(group => group._count._all > 1).map(group => group.filePath)),
    urls: new Set(urlGroups.filter(group => group._count._all > 1).map(group => group.sourceUrl)) };
}

async function thumbnailIssue(row: Row, inspector: ReturnType<typeof mediaFileInspector>): Promise<string | null> {
  if (!row.thumbnailPath) return row.type === "VIDEO" ? "등록된 썸네일이 없습니다." : null;
  const status = await inspector.inspect(row.thumbnailPath);
  if (status.kind === "missing" || (status.kind === "present" && status.bytes === 0)) return "썸네일 파일이 없거나 비어 있습니다.";
  if (status.kind !== "present") return null;
  const prefix = await probeFileSystem(readPrefix(resolveMediaPath(row.thumbnailPath), THUMB_PREFIX_BYTES).catch(() => null));
  if (!prefix) return null;
  const metadata = await sharp(prefix, { limitInputPixels: 268_402_689 }).metadata().catch(() => null);
  if (!metadata?.width || !metadata.height || (Math.max(metadata.width, metadata.height) >= 320 && Math.min(metadata.width, metadata.height) >= 160)) return null;
  return `${metadata.width} × ${metadata.height}px`;
}

export async function inspectLibrary(user: SessionUser, after: string | null): Promise<HealthResult> {
  const visible = visibleMediaWhere(user);
  const [page, total, coverage] = await Promise.all([
    prisma.media.findMany({ where: { AND: [visible, ...(after ? [{ id: { gt: after } }] : [])] },
      select, orderBy: { id: "asc" }, take: BATCH_SIZE + 1 }),
    prisma.media.count({ where: visible }),
    inspectCoverage(),
  ]);
  const rows = page.slice(0, BATCH_SIZE);
  const duplicates = await duplicateCandidates(rows, visible);
  const inspector = mediaFileInspector();
  const files = new Map<string, ReturnType<typeof inspector.inspect>>();
  const thumbnails = new Map<string, Promise<string | null>>();
  const items: HealthItem[] = [];
  async function inspect(row: Row): Promise<HealthItem | null> {
    const issues: HealthIssue[] = [];
    let source = files.get(row.filePath);
    if (!source) {
      source = inspector.inspect(row.filePath, true);
      files.set(row.filePath, source);
    }
    let thumbnail = row.thumbnailPath ? thumbnails.get(row.thumbnailPath) : undefined;
    if (!thumbnail) {
      thumbnail = thumbnailIssue(row, inspector);
      if (row.thumbnailPath) thumbnails.set(row.thumbnailPath, thumbnail);
    }
    const [file, thumb] = await Promise.all([source, thumbnail]);
    if (file.kind === "missing") issues.push({ category: "missing", detail: "등록된 위치에 원본이 없습니다." });
    if (file.kind === "unavailable") issues.push({ category: "unavailable", detail: "저장소 연결 또는 읽기 권한을 확인하세요." });
    if (duplicates.paths.has(row.filePath)) issues.push({ category: "duplicate", detail: "같은 파일을 참조하는 항목이 있습니다." });
    else if (duplicates.urls.has(row.sourceUrl)) issues.push({ category: "duplicate", detail: "같은 원본 URL을 쓰는 항목이 있습니다." });
    if (thumb) issues.push({ category: "thumbnail", detail: thumb });
    if (row._count.tags === 0) issues.push({ category: "untagged", detail: "분류 태그를 추가할 수 있습니다." });
    if (!row.personId) issues.push({ category: "noPerson", detail: "이 항목에 연결된 인물이 없습니다." });
    if (file.kind === "present") {
      if (file.bytes === 0 || (row.fileSize && file.bytes < row.fileSize * .95)) {
        issues.push({ category: "damaged", detail: file.bytes === 0 ? "원본이 0바이트입니다." : "기록된 크기보다 현재 파일이 작습니다." });
      }
      const backedUp = coverage.state === "available" ? coverage.files[manifestKey(row.filePath)] : null;
      if (coverage.state === "unconfigured" || (coverage.state === "available" &&
        (backedUp?.bytes !== file.bytes || backedUp.modifiedAt !== file.modifiedAt))) {
        issues.push({ category: "unbacked", detail: coverage.state === "unconfigured" ? "파일 백업 폴더가 설정되지 않았습니다." : "백업 목록에서 현재 원본의 사본을 찾지 못했습니다." });
      }
    }
    return issues.length ? { id: row.id, title: row.title, thumbnail: getThumbnailSrc(row.id, row.thumbnailPath), issues } : null;
  }
  for (let index = 0; index < rows.length; index += PROBE_CONCURRENCY) {
    const batch = await Promise.all(rows.slice(index, index + PROBE_CONCURRENCY).map(inspect));
    items.push(...batch.filter(item => item !== null));
  }
  return { scanned: rows.length, total, next: page.length > BATCH_SIZE ? rows.at(-1)!.id : null, backup: coverage.state, items };
}
