import { NextResponse } from "next/server";
import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { inspectInBatches, mediaFileInspector } from "@/lib/media-file-state";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { inspectCoverage, verifyBackupCopy } from "@/lib/media-backup-coverage";
import { prisma } from "@/lib/prisma";

interface Observation {
  kind: "present" | "missing" | "unavailable" | "link";
  bytes?: number;
  modifiedAt?: string;
  expires: number;
}

const observations = new Map<string, Promise<Observation>>();
const CACHE_MS = 60_000;
const BATCH_LIMIT = 32;

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const ids = [...new Set((new URL(request.url).searchParams.get("ids") ?? "").split(",").filter(id => /^[A-Za-z0-9_-]{1,80}$/.test(id)))];
  if (ids.length > BATCH_LIMIT) return NextResponse.json({ error: "한 번에 확인할 영상이 너무 많습니다." }, { status: 400 });
  if (!ids.length) return NextResponse.json({ states: {}, backedUp: [] });
  const media = await prisma.media.findMany({
    where: { AND: [visibleMediaWhere(user), { id: { in: ids }, filePath: { not: "" } }] },
    select: { id: true, filePath: true },
  });
  const inspector = mediaFileInspector();

  const coverage = media.length ? inspectCoverage().catch(() => ({ state: "unavailable" as const })) : null;
  const observe = async (filePath: string): Promise<Observation> => {
    const current = observations.get(filePath);
    const report = await current;
    if (report && report.expires > Date.now()) return report;
    // A concurrent request may already be checking this file again.
    const refreshed = observations.get(filePath);
    if (refreshed && refreshed !== current) return refreshed;
    const pending = inspector.inspect(filePath, true).catch(() => ({ kind: "unavailable" as const }))
      .then(state => ({ ...state, expires: Date.now() + CACHE_MS }));
    observations.delete(filePath);
    observations.set(filePath, pending);
    const oldest = observations.keys().next().value;
    if (observations.size > 512 && oldest) observations.delete(oldest);
    return pending;
  };

  const results = await inspectInBatches(media, async ({ id, filePath }) => {
    const { kind, bytes, modifiedAt } = await observe(filePath);
    const backup = kind === "present" && bytes && coverage
      ? await verifyBackupCopy(await coverage, filePath, { bytes, modifiedAt })
      : false;
    return { id, kind, backup };
  });
  return NextResponse.json({
    backedUp: results.filter(result => result.backup).map(result => result.id),
    states: Object.fromEntries(results.flatMap(({ id, kind }) =>
      kind === "missing" ? [[id, "missing"]] : kind === "unavailable" ? [[id, "offline"]] : [])),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
