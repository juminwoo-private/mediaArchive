import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, notFound, unauthorized } from "@/lib/api-auth";
import { trashMediaWhere } from "@/lib/media-visibility";
import { observeWork } from "@/lib/background-work";
import { inspectCoverage, verifyBackupCopy } from "@/lib/media-backup-coverage";
import { inspectTrash, purgeTrash, restoreTrash, restoreTrashBatch, retryTrash, TrashError } from "@/lib/trash-files";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const limit = 50;
function failure(error: unknown) {
  if (error instanceof TrashError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  console.error("[trash]", (error as NodeJS.ErrnoException)?.code);
  return NextResponse.json({ error: "파일 처리에 실패했습니다. NAS 연결, 파일 사용 여부와 권한을 확인하세요." }, { status: 503, headers });
}

export async function GET(req?: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const query = req ? new URL(req.url).searchParams : null;
  const id = query?.get("preview");
  if (id) {
    const row = await prisma.media.findFirst({ where: { ...trashMediaWhere(user), id } });
    if (!row) return notFound();
    try {
      const { files, original, summary } = await inspectTrash(row);
      const coverage = files.length ? await inspectCoverage().catch(() => null) : null;
      const paths = await Promise.all(files.map(async file => {
        const backedUp = coverage ? await verifyBackupCopy(coverage, file.file, file).catch(() => false) : false;
        return { path: file.file, bytes: file.bytes, backedUp };
      }));
      return NextResponse.json({ ...summary, paths, missingPath: summary.missing ? original : null }, { headers });
    }
    catch (error) { return failure(error); }
  }
  const offset = Number(query?.get("offset") ?? 0);
  const search = (query?.get("q") ?? "").trim().slice(0, 150);
  const sort = query?.get("sort");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647) return NextResponse.json({ error: "목록 위치가 올바르지 않습니다." }, { status: 400 });
  const [rows, records] = await Promise.all([
    prisma.media.findMany({
      where: {
        AND: [trashMediaWhere(user), ...(search ? [{ OR: [{ title: { contains: search } }, { person: { name: { contains: search } } }] }] : [])],
      },
      select: { id: true, title: true, deletedAt: true, fileSize: true, thumbnailPath: true, person: { select: { name: true } } },
      orderBy: [
        ...(sort === "size" ? [{ fileSize: { sort: "desc" as const, nulls: "last" as const } }] : []),
        { deletedAt: "desc" }, { id: "asc" },
      ], skip: offset, take: limit + 1,
    }),
    prisma.settings.findMany({ where: { key: { startsWith: "TRASH_PENDING:" } }, select: { key: true, value: true } }),
  ]);
  const pending = records.flatMap(record => {
    try {
      const entry = JSON.parse(record.value);
      if (typeof entry.committed !== "boolean" || typeof entry.hidden !== "boolean" ||
        (user.role !== "ADMIN" && entry.owner !== user.id) || (entry.hidden && !user.secretMode)) return [];
      return [{ id: record.key.slice("TRASH_PENDING:".length), committed: entry.committed }];
    } catch { return []; }
  });
  const items = rows.slice(0,limit).map(({ id, title, deletedAt, fileSize, thumbnailPath, person }) => ({
    id, title, deletedAt, fileSize, personName: person?.name ?? null,
    thumbnail: thumbnailPath ? "/api/stream?id=" + encodeURIComponent(id) + "&type=trash-thumb" : null,
  }));
  return NextResponse.json({ items, pending, more: rows.length > limit }, { headers });
}

/** 여러 개 선택(`items: [{id, deletedAt}]`, 최대 50개)을 확인해 id → 삭제 시각으로 돌려준다. 올바르지 않으면 null */
function selectedVersions(entries: unknown): Map<string, string> | null {
  const versions = new Map<string, string>();
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > limit) return null;
  for (const entry of entries) {
    if (entry && typeof entry === "object" && "id" in entry && "deletedAt" in entry &&
      typeof entry.id === "string" && entry.id.length && typeof entry.deletedAt === "string") {
      versions.set(entry.id, entry.deletedAt);
    }
  }
  return versions.size === entries.length ? versions : null;
}

async function act(req: Request, permanent: boolean) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const body = await req.json().catch(() => null);
  if (body?.items !== undefined) {
    const versions = selectedVersions(body.items);
    if (!versions) return NextResponse.json({ error: `${permanent ? "영구 삭제" : "복원"}할 영상을 1개부터 50개까지 선택하세요.` }, { status: 400, headers });
    if (permanent && body.confirm !== "PERMANENT_DELETE") return NextResponse.json({ error: "영구 삭제 확인이 필요합니다" }, { status: 400, headers });
    try {
      const rows = await prisma.media.findMany({ where: { ...trashMediaWhere(user), id: { in: [...versions.keys()] } } });
      if (rows.length !== versions.size) return notFound();
      if (rows.some(row => row.deletedAt?.toISOString() !== versions.get(row.id))) throw new TrashError("휴지통 상태가 변경되었습니다.");
      if (!permanent) {
        await restoreTrashBatch(rows);
        return NextResponse.json({ success: true, restored: rows.length }, { headers });
      }
      // 하나씩 지운다. 삭제 당시 파일 정보가 없는 예전 항목(파일 목록을 직접 봐야 함)·파일이 바뀐 항목·NAS에 닿지 않는 항목은
      // 건너뛰고 개수만 알린다 (purgeTrash가 실패한 항목의 파일은 원래대로 돌려 둔다)
      let deleted = 0, pending = 0, skipped = 0;
      for (const media of rows) {
        try {
          const result = await observeWork(
            `trash:${user.id}:${media.isHidden ? "private" : "normal"}:${media.id}`,
            "영구 삭제", () => purgeTrash(media), outcome => outcome.pending,
          );
          deleted++;
          if (result.pending) pending++;
        } catch (error) {
          if (!(error instanceof TrashError)) console.error("[trash] 영구 삭제 건너뜀:", media.id, (error as NodeJS.ErrnoException)?.code);
          skipped++;
        }
      }
      return NextResponse.json({ success: true, deleted, pending, skipped }, { headers });
    } catch (error) { return failure(error); }
  }
  if (!body?.id || typeof body.id !== "string") return NextResponse.json({ error: "영상을 선택하세요" }, { status: 400 });
  try {
    if (!permanent && body.retry === true) {
      await retryTrash(body.id, user);
      return NextResponse.json({ success: true });
    }
    const media = await prisma.media.findFirst({ where: { ...trashMediaWhere(user), id: body.id } });
    if (!media) return notFound();
    if (body.deletedAt && body.deletedAt !== media.deletedAt?.toISOString()) throw new TrashError("휴지통 상태가 변경되었습니다.");
    if (permanent) {
      if (body.confirm !== "PERMANENT_DELETE") return NextResponse.json({ error: "영구 삭제 확인이 필요합니다" }, { status: 400 });
      return NextResponse.json(await observeWork(
        `trash:${user.id}:${media.isHidden ? "private" : "normal"}:${media.id}`,
        "영구 삭제", () => purgeTrash(media, body.token), result => result.pending,
      ));
    }
    await restoreTrash(media);
    return NextResponse.json({ success: true });
  } catch (error) { return failure(error); }
}
export const POST = (req: Request) => act(req, false);
export const DELETE = (req: Request) => act(req, true);
