import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Media, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { allowedMediaRoots } from "@/lib/allowed-paths";
import { resolveMediaPath, mediaDeletionPaths } from "@/lib/media-files";
import { probeFileSystem, probeListing, sharesStorage } from "@/lib/media-storage";
import { inspectInBatches } from "@/lib/media-file-state";

type Entry = Pick<Media, "id" | "filePath" | "thumbnailPath" | "deletedAt" | "fileSize" | "userId" | "isHidden" | "sourceUrl">;
type FileInfo = { file: string; signature: string; bytes: number; links: number; modifiedAt: string };
type Move = FileInfo & { staged: string };
const key = (id: string) => "TRASH_SNAPSHOT:" + id;
const pendingKey = (id: string) => "TRASH_PENDING:" + id;
const normalize = (file: string) => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
const digest = (input: unknown) => createHash("sha256").update(JSON.stringify(input)).digest("hex");
const local = (file: string | null): file is string => !!file && !/^https?:/i.test(file);
const changed = "휴지통에 넣은 뒤 파일이 변경되어 삭제를 중단했습니다. 원본 위치를 확인하세요.";
export class TrashError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

async function probe<T>(promise: Promise<T>) {
  const result = await probeFileSystem(promise);
  if (result == null) throw new TrashError("저장소 응답이 없습니다. NAS 연결을 확인하세요.", 503);
  return result;
}

/** 폴더 목록 읽기: 파일이 수백 개인 NAS 폴더는 3초를 넘기므로 길게 기다린다 (probeListing) */
async function probeList<T>(promise: Promise<T>) {
  const result = await probeListing(promise);
  if (result == null) throw new TrashError("저장소 응답이 없습니다. NAS 연결을 확인하세요.", 503);
  return result;
}

async function info(file: string): Promise<FileInfo | null> {
  try {
    const stat = await probe(fs.lstat(file, { bigint: true }));
    if (!stat.isFile()) throw new TrashError("파일이 아닌 경로나 바로가기는 삭제할 수 없습니다.");
    return { file, bytes: Number(stat.size), links: Number(stat.nlink), modifiedAt: stat.mtime.toISOString(),
      signature: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.birthtimeNs].join(":") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      if (!(await probe(fs.stat(path.dirname(file)))).isDirectory()) throw error;
      return null;
    }
    throw error;
  }
}

function within(root: string, file: string) {
  const relative = path.relative(root, file);
  return !!relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
}

// An absent file is safe to skip only when its parent is readable and still inside a configured root.
async function checkedPath(file: string, roots: string[]) {
  if (!path.isAbsolute(file)) throw new TrashError("파일의 절대 경로를 확인하세요.", 403);
  const parent = await probe(fs.realpath(path.dirname(file)));
  const full = path.join(parent, path.basename(file));
  if (!roots.some(root => within(root, full))) throw new TrashError("허용 폴더 밖의 파일은 삭제할 수 없습니다.", 403);
  return full;
}

async function inventory(media: Entry, roots: string[], listings = new Map<string, Promise<string[]>>()) {
  const original = local(media.filePath) ? await checkedPath(resolveMediaPath(media.filePath), roots) : null;
  const thumbnail = local(media.thumbnailPath) ? await checkedPath(resolveMediaPath(media.thumbnailPath), roots) : null;
  const dirs = new Map<string, string[]>();
  if (original) {
    const dir = path.dirname(original);
    if (!listings.has(dir)) listings.set(dir, probeList(fs.readdir(dir)));
    dirs.set(dir, await listings.get(dir)!);
  }
  const paths = mediaDeletionPaths({ filePath: original, thumbnailPath: thumbnail }, dirs);
  const files = (await inspectInBatches(paths, info)).filter((file): file is FileInfo => !!file);
  const main = files.find(item => item.file === original);
  if (main && media.fileSize != null && main.bytes !== media.fileSize) throw new TrashError(changed);
  return { files, missing: Boolean(original && !main), original };
}

const identity = (media: Entry) => ({
  id: media.id, deletedAt: media.deletedAt, filePath: media.filePath, thumbnailPath: media.thumbnailPath,
  userId: media.userId, isHidden: media.isHidden, sourceUrl: media.sourceUrl, fileSize: media.fileSize,
});

export async function moveToTrash(rows: Entry[]) {
  if (!rows.length) return;
  const roots = rows.some(row => local(row.filePath) || local(row.thumbnailPath)) ? await allowedMediaRoots() : [];
  const listings = new Map<string, Promise<string[]>>();
  const snapshots = await inspectInBatches(rows, async row => {
    try {
      const { files } = await inventory(row, roots, listings);
      return Object.fromEntries(files.map(item => [digest(normalize(item.file)), item.signature]));
    } catch {
      // A disconnected drive must not prevent reversible removal from the library.
      return null;
    }
  });
  const deletedAt = new Date();
  await prisma.$transaction(async tx => {
    for (const [i, row] of rows.entries()) {
      const result = await tx.media.updateMany({ where: { ...identity(row), deletedAt: null }, data: { deletedAt } });
      if (!result.count) throw new TrashError(changed);
      const value = JSON.stringify({ deletedAt, files: snapshots[i] });
      await tx.settings.upsert({ where: { key: key(row.id) }, create: { key: key(row.id), value }, update: { value } });
    }
  }, { timeout: 30000 });
  return deletedAt;
}

export async function restoreTrash(media: Entry) {
  await restoreTrashBatch([media]);
}

export async function restoreTrashBatch(rows: Entry[]) {
  await prisma.$transaction(async tx => {
    const ids = rows.map(row => row.id);
    if (await tx.settings.count({ where: { key: { in: ids.map(pendingKey) } } })) throw new TrashError("선택한 항목 중 파일 정리가 진행 중인 영상이 있습니다.");
    for (const row of rows) {
      const result = await tx.media.updateMany({ where: identity(row), data: { deletedAt: null } });
      if (!result.count) throw new TrashError("휴지통 상태가 변경되었습니다.");
    }
    await tx.settings.deleteMany({ where: { key: { in: ids.map(key) } } });
  });
}

export async function inspectTrash(media: Entry) {
  const roots = local(media.filePath) || local(media.thumbnailPath) ? await allowedMediaRoots() : [];
  const { files, missing, original } = await inventory(media, roots);
  const saved = await prisma.settings.findUnique({ where: { key: key(media.id) } });
  const snapshot = saved && JSON.parse(saved.value);
  if (snapshot && !snapshot.files && files.length) {
    throw new TrashError("삭제 당시 파일 상태를 확인하지 못했습니다. 저장소 연결 후 복원하고 다시 휴지통에 넣어 주세요.");
  }
  if (snapshot && (snapshot.deletedAt !== media.deletedAt?.toISOString() ||
      files.some(f => snapshot.files[digest(normalize(f.file))] !== f.signature))) throw new TrashError(changed);
  if (!snapshot && files.length && media.deletedAt && files.some(f => {
    const [, , , mtime, birth] = f.signature.split(":");
    return Math.max(Number(mtime), Number(birth)) / 1e6 > media.deletedAt!.getTime() + 1000;
  })) throw new TrashError(changed);
  files.sort((a,b) => a.file.localeCompare(b.file));
  const groups = new Map<string, FileInfo[]>();
  for (const file of files) {
    const key = file.links > 1 ? file.signature : file.file;
    const group = groups.get(key) ?? [];
    group.push(file);
    groups.set(key, group);
  }
  const reclaimableBytes = [...groups.values()].reduce((bytes, group) =>
    bytes + (group.length >= group[0].links ? group[0].bytes : 0), 0);
  return { files, original, summary: { count: files.length, bytes: files.reduce((n,f) => n + f.bytes, 0), reclaimableBytes,
    missing, legacy: !snapshot && files.length > 0, token: digest([identity(media), files]) } };
}

async function checkReferences(tx: Prisma.TransactionClient, media: Entry, files: FileInfo[]) {
  if (!files.length) return;
  const targets = new Set(files.map(f => normalize(f.file)));
  const names = new Set(files.map(f => path.basename(f.file).toLowerCase()));
  const rows = await tx.media.findMany({ where: { id: { not: media.id } }, select: { filePath: true, thumbnailPath: true } });
  const profiles = await tx.person.findMany({ where: { profileImage: { not: null } }, select: { profileImage: true } });
  const references = new Set<string>();
  // Compute potential shared sidecars using only the names in this deletion.
  const subtitles = files.map(f => path.basename(f.file)).filter(name => name.toLowerCase().endsWith(".vtt"));
  for (const row of rows) {
    const filePath = local(row.filePath) ? row.filePath : null;
    if (filePath) references.add(resolveMediaPath(filePath));
    if (local(row.thumbnailPath)) references.add(resolveMediaPath(row.thumbnailPath));
    const dirs = new Map<string, string[]>();
    if (filePath) dirs.set(path.dirname(resolveMediaPath(filePath)), subtitles);
    for (const ref of mediaDeletionPaths({ filePath, thumbnailPath: row.thumbnailPath }, dirs)) {
      if (names.has(path.basename(ref).toLowerCase())) references.add(ref);
    }
  }
  for (const person of profiles) if (local(person.profileImage)) references.add(resolveMediaPath(person.profileImage));
  const shared = new TrashError("다른 영상이나 인물도 같은 파일을 사용 중입니다. 파일 경로를 확인하세요.");
  const byParent = new Map<string, Set<string>>();
  const nameKey = (name: string) => process.platform === "win32" ? name.toLowerCase() : name;
  for (const ref of references) {
    if (targets.has(normalize(ref))) throw shared;
    const parent = path.dirname(ref);
    const siblings = byParent.get(parent) ?? new Set<string>();
    siblings.add(path.basename(ref));
    byParent.set(parent, siblings);
  }
  const listings = new Map<string, Promise<{ names: Set<string>; links: Set<string> }>>();
  await inspectInBatches([...byParent], async ([parent, siblings]) => {
    // 존재하지 않는 무관한 오프라인·삭제 폴더(ENOENT/ENOTDIR)는 삭제 대상 파일의 별칭일 수 없으므로 건너뛴다.
    const resolvedParent = await probe(
      fs.realpath(parent).catch((error: NodeJS.ErrnoException) => {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return { missing: true as const };
        throw error;
      }),
    );
    if (typeof resolvedParent !== "string") return;
    const canonical = resolvedParent;
    let listing = listings.get(normalize(canonical));
    if (!listing) {
      listing = probeList(fs.readdir(canonical, { withFileTypes: true }))
        .then(entries => ({
          names: new Set(entries.map(entry => nameKey(entry.name))),
          links: new Set(entries.filter(entry => entry.isSymbolicLink()).map(entry => entry.name.normalize().toLowerCase())),
        }));
      listings.set(normalize(canonical), listing);
    }
    const entries = await listing;
    const candidates = [...siblings].filter(name => {
      if (targets.has(normalize(path.join(canonical, name)))) throw shared;
      // Missing Windows names may be alternate short names, absent from readdir.
      return names.has(name.toLowerCase()) || entries.links.has(name.normalize().toLowerCase()) ||
        (process.platform === "win32" && !entries.names.has(nameKey(name)));
    });
    await inspectInBatches(candidates, async name => {
      try {
        if (targets.has(normalize(await probe(fs.realpath(path.join(canonical, name)))))) throw shared;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    });
  });
}

async function clearRelations(tx: Prisma.TransactionClient, media: Entry) {
  const jobs = { OR: [{ mediaId: media.id }, { options: JSON.stringify({ replaceMediaId: media.id }) },
    ...(media.sourceUrl ? [{ url: media.sourceUrl, mediaId: null, userId: media.userId }] : [])] };
  if (await tx.downloadJob.count({ where: { ...jobs, status: { in: ["QUEUED","RUNNING"] } } })) {
    throw new TrashError("관련 다운로드를 완료하거나 취소한 뒤 다시 시도하세요.");
  }
  await tx.downloadJob.deleteMany({ where: jobs });
  const indexes = await tx.$queryRaw<{name: string}[]>`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('SubtitleCueIndex','SubtitleIndexMeta')`;
  if (indexes.some(t => t.name === "SubtitleCueIndex")) await tx.subtitleCueIndex.deleteMany({ where: { mediaId: media.id } });
  if (indexes.some(t => t.name === "SubtitleIndexMeta")) await tx.subtitleIndexMeta.deleteMany({ where: { mediaId: media.id } });
  await tx.settings.deleteMany({ where: { key: { in: [key(media.id), "INTEGRITY:" + media.id, "IMPORTED:" + media.id] } } });
}

type Journal = { moves: Move[]; owner: string | null; hidden: boolean; committed: boolean };
const busy = (globalThis as typeof globalThis & { trashBusy?: Set<string> }).trashBusy ??= new Set<string>();
async function settle(id: string, journal: Journal) {
  const results = await Promise.allSettled(journal.moves.map(async move => {
    const current = await info(move.staged);
    if (!current) {
      if (!journal.committed && (await info(move.file))?.signature !== move.signature) throw new TrashError(changed);
      return;
    }
    if (current.signature !== move.signature) throw new TrashError(changed);
    if (journal.committed) await fs.unlink(move.staged);
    else {
      const original = await info(move.file);
      if (original && original.signature !== move.signature) throw new TrashError(changed);
      // An exclusive hard link leaves any new occupant untouched. A restart between
      // link and unlink can safely finish by recognizing the same file at both paths.
      if (!original) {
        let movedByRename = false;
        try {
          await fs.link(move.staged, move.file);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code;
          if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS", "EXDEV"].includes(code ?? "")) throw error;
          if (await info(move.file)) throw new TrashError(changed);
          await fs.rename(move.staged, move.file);
          movedByRename = true;
        }
        if ((await info(move.file))?.signature !== move.signature) throw new TrashError(changed);
        if (!movedByRename) await fs.unlink(move.staged);
      } else {
        if ((await info(move.file))?.signature !== move.signature) throw new TrashError(changed);
        await fs.unlink(move.staged);
      }
    }
  }));
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  await prisma.settings.deleteMany({ where: { key: pendingKey(id) } });
}

type TrashUser = { id: string; role: string; secretMode?: boolean };

export async function retryTrash(id: string, user: TrashUser) {
  await recoverTrashJournal(id, user);
}

async function recoverTrashJournal(id: string, user?: TrashUser) {
  if (busy.has(id)) throw new TrashError("이미 처리 중입니다.");
  busy.add(id);
  try {
    const record = await prisma.settings.findUnique({ where: { key: pendingKey(id) } });
    if (!record) throw new TrashError("이미 정리된 작업입니다.");
    const journal: Journal = JSON.parse(record.value);
    if (user && ((user.role !== "ADMIN" && journal.owner !== user.id) || (journal.hidden && !user.secretMode))) throw new TrashError("접근할 수 없습니다.", 403);
    if (typeof journal.committed !== "boolean" || !Array.isArray(journal.moves)) throw new TrashError(changed);
    const media = await prisma.media.findUnique({ where: { id }, select: { deletedAt: true } });
    if (journal.committed ? media : !media?.deletedAt) throw new TrashError(changed);
    const roots = await allowedMediaRoots();
    for (const move of journal.moves) {
      if (await checkedPath(move.file, roots) !== move.file || path.dirname(move.staged) !== path.dirname(move.file)
        || !/^\.archive-trash-[a-f0-9-]{36}\.pending$/.test(path.basename(move.staged))) throw new TrashError(changed);
    }
    await settle(id, journal);
  } finally { busy.delete(id); }
}

export async function recoverPendingTrash() {
  const records = await prisma.settings.findMany({ where: { key: { startsWith: "TRASH_PENDING:" } }, select: { key: true } });
  const results = await inspectInBatches(records, async record => {
    try {
      await recoverTrashJournal(record.key.slice("TRASH_PENDING:".length));
      return true;
    } catch {
      // Unavailable or conflicting files stay in the journal for a later retry.
      return false;
    }
  });
  const pending = results.filter(result => !result).length;
  if (pending) console.warn("[trash] 재시도가 필요한 파일 정리 작업:", pending);
}

export async function purgeTrash(media: Entry, token?: string) {
  const id = media.id;
  if (busy.has(id)) throw new TrashError("이미 처리 중입니다.");
  busy.add(id);
  try {
    if (await sharesStorage()) {
      // 다른 PC의 서버가 같은 파일을 쓰고 있을 수 있어 파일은 그대로 두고 이 서버 목록과 기록만 지운다
      // (파일을 건드리지 않으므로 예전 항목의 파일 확인·NAS 연결도 필요 없다)
      await prisma.$transaction(async tx => {
        const result = await tx.media.deleteMany({ where: identity(media) });
        if (!result.count) throw new TrashError(changed);
        await clearRelations(tx, media);
      }, { timeout: 30000 });
      return { success: true, pending: false, keptFiles: true };
    }
    const { files, summary } = await inspectTrash(media);
    if ((summary.legacy || token !== undefined) && token !== summary.token) throw new TrashError("파일 정보를 다시 확인한 뒤 삭제하세요.");
    const moves = files.map(file => ({ ...file, staged: path.join(path.dirname(file.file), ".archive-trash-" + randomUUID() + ".pending") }));
    const journal: Journal = { moves, owner: media.userId, hidden: media.isHidden, committed: false };
    const where = { key: pendingKey(id) };
    // Persist the undo plan before the first rename. The commit flag changes atomically with the media row.
    try {
      await prisma.settings.create({ data: { ...where, value: JSON.stringify(journal) } });
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002") {
        throw new TrashError("이전 파일 정리 작업이 남아 있습니다. 재시도를 먼저 진행하세요.", 409);
      }
      throw error;
    }
    try {
      await prisma.$transaction(async tx => {
        const result = await tx.media.deleteMany({ where: identity(media) });
        if (!result.count) throw new TrashError(changed);
        await checkReferences(tx, media, files);
        await clearRelations(tx, media);
        for (const move of moves) {
          if ((await info(move.file))?.signature !== move.signature) throw new TrashError(changed);
          await fs.rename(move.file, move.staged);
          if ((await info(move.staged))?.signature !== move.signature) throw new TrashError(changed);
        }
        await tx.settings.update({ where, data: { value: JSON.stringify({ ...journal, committed: true }) } });
      }, { timeout: 30000 });
    } catch (error) {
      const saved = await prisma.settings.findUnique({ where });
      if (saved) {
        const plan: Journal = JSON.parse(saved.value);
        await settle(id, plan);
      }
      throw error;
    }
    try { await settle(id, { ...journal, committed: true }); }
    catch { return { success: true, pending: true }; }
    return { success: true, pending: false };
  } finally { busy.delete(id); }
}
