import { createHash } from "node:crypto";
import { constants, type Stats } from "node:fs";
import fs from "node:fs/promises";
import type { SessionUser } from "@/lib/api-auth";
import { inspectAllowedMediaPath } from "@/lib/allowed-paths";
import { mediaFileInspector } from "@/lib/media-file-state";
import { resolveMediaPath } from "@/lib/media-files";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { prisma } from "@/lib/prisma";

type Problem = "missing" | "unreadable" | "changed" | "duplicate";
type Finding = { id: string; title: string; problems: Problem[] };
export type IntegrityResult = {
  canceled: boolean;
  scanned: number;
  baselines: number;
  counts: Record<Problem, number>;
  findings: Finding[];
};

const PAGE_SIZE = 48;
const FINDING_LIMIT = 100;
const CHUNK_BYTES = 256 * 1024;
const STALL_MS = 15000;
const baselineKey = (id: string) => "INTEGRITY:" + id;
const isLocal = (value: string) => Boolean(value.trim()) && !/^https?:\/\//i.test(value);

function sameFile(a: Stats, b: Stats) {
  return a.size === b.size && a.dev === b.dev && a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Hold at most one chunk in memory and never read past the starting file size. */
export async function hashMediaFile(filename: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const before = await fs.lstat(filename);
  if (!before.isFile() || !before.size) return null;
  signal.throwIfAborted();
  const file = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const start = await file.stat();
    if (!sameFile(before, start) || !start.isFile()) return null;
    signal.throwIfAborted();
    const stall = new AbortController();
    const input = file.createReadStream({
      autoClose: false, end: start.size - 1, highWaterMark: CHUNK_BYTES, signal: AbortSignal.any([signal, stall.signal]),
    });
    const timeout = setTimeout(() => stall.abort(), STALL_MS);
    const hash = createHash("sha256");
    let bytes = 0;
    try {
      for await (const chunk of input) {
        timeout.refresh();
        hash.update(chunk);
        bytes += chunk.length;
      }
    } finally {
      clearTimeout(timeout);
    }
    const after = await fs.lstat(filename);
    return bytes === start.size && sameFile(start, after) && after.isFile() ? hash.digest("hex") : null;
  } finally {
    await file.close();
  }
}

type Check = { filePath: string; digest?: string; problem?: Problem; baseline?: boolean };

export async function scanFileIntegrity(user: SessionUser, signal: AbortSignal, onProgress?: (percent: number) => void): Promise<IntegrityResult> {
  const visible = visibleMediaWhere(user);
  const resolve = await inspectAllowedMediaPath();
  const inspector = mediaFileInspector();
  const checked = new Map<string, Check>();
  const total = onProgress ? await prisma.media.count({ where: visible }) : 0;
  let visited = 0;
  let lastProgress = 0;
  let after: string | undefined;
  try {
    while (!signal.aborted) {
      const rows = await prisma.media.findMany({
        where: { AND: [visible, ...(after ? [{ id: { gt: after } }] : [])] },
        orderBy: { id: "asc" }, take: PAGE_SIZE, select: { id: true, filePath: true },
      });
      if (!rows.length) break;
      after = rows.at(-1)!.id;
      for (const { id, filePath } of rows) {
        signal.throwIfAborted();
        const progress = Math.min(99, Math.floor(100 * visited++ / Math.max(1, total)));
        if (onProgress && progress > lastProgress) {
          lastProgress = progress;
          onProgress(progress);
        }
        if (!isLocal(filePath)) continue;
        const check: Check = { filePath };
        const resolved = await resolve(filePath);
        signal.throwIfAborted();
        if (resolved.kind === "missing") {
          check.problem = await inspector.reachable(resolveMediaPath(filePath)) ? "missing" : "unreadable";
        } else if (resolved.kind !== "available") check.problem = "unreadable";
        else {
          const digest = await hashMediaFile(resolved.path, signal).catch(() => null);
          signal.throwIfAborted();
          if (!digest) check.problem = "unreadable";
          else {
            check.digest = digest;
            // Recheck the row inside the same transaction that registers the baseline.
            const value = await prisma.$transaction(async tx => {
              const media = await tx.media.findFirst({ where: { id, filePath, AND: [visible] }, select: { id: true } });
              if (!media || signal.aborted) return null;
              const key = baselineKey(id);
              const baseline = await tx.settings.findUnique({ where: { key } });
              if (baseline) return baseline.value;
              await tx.settings.create({ data: { key, value: digest } });
              return undefined;
            });
            if (value === null) continue;
            if (value === undefined) check.baseline = true;
            else if (value !== digest) check.problem = "changed";
          }
        }
        checked.set(id, check);
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }

  // Recheck visibility and paths before returning results from a long-running scan.
  const results: (Check & { id: string; title: string })[] = [];
  const hashes = new Map<string, number>();
  const ids = [...checked.keys()];
  for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) {
    const rows = await prisma.media.findMany({
      where: { AND: [visible, { id: { in: ids.slice(offset, offset + PAGE_SIZE) } }] },
      select: { id: true, title: true, filePath: true }, orderBy: { id: "asc" },
    });
    for (const { id, title, filePath } of rows) {
      const check = checked.get(id);
      if (check?.filePath !== filePath) continue;
      results.push({ ...check, id, title });
      if (check.digest) hashes.set(check.digest, (hashes.get(check.digest) ?? 0) + 1);
    }
  }

  const counts = { missing: 0, unreadable: 0, changed: 0, duplicate: 0 };
  const findings: Finding[] = [];
  let baselines = 0;
  for (const { id, title, digest, problem, baseline } of results) {
    if (baseline) baselines++;
    const problems: Problem[] = problem ? [problem] : [];
    if (digest && (hashes.get(digest) ?? 0) > 1) problems.push("duplicate");
    for (const value of problems) counts[value]++;
    if (problems.length && findings.length < FINDING_LIMIT) findings.push({ id, title, problems });
  }
  if (!signal.aborted) onProgress?.(100);
  return { canceled: signal.aborted, scanned: results.length, baselines, counts, findings };
}
