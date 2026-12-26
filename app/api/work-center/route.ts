import { getSessionUser, forbidden, unauthorized } from "@/lib/api-auth";
import { backgroundWorkStatus } from "@/lib/background-work";
import { getMediaBackupStatus } from "@/lib/media-backup-service";
import { visibleMediaWhere } from "@/lib/media-visibility";
import { requestPreview } from "@/lib/media-preview";
import { requestAudioOnly, requestLowQuality } from "@/lib/media-transcode";
import { refreshChart } from "@/lib/music-charts";
import { prisma } from "@/lib/prisma";
import { diagnosticLabel, mediaWorkId, type TaskView } from "@/lib/work-center";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const admin = user.role === "ADMIN";
  const jobs = backgroundWorkStatus();
  const ids = [...new Set(jobs.flatMap(job => mediaWorkId(job.id) ?? []))];
  const media = ids.length ? await prisma.media.findMany({
    where: { AND: visibleMediaWhere(user), id: { in: ids }, ...(!admin && { userId: user.id }) },
    select: { id: true, title: true },
  }) : [];
  const titles = new Map(media.map(m => [m.id, m.title]));
  const tasks: TaskView[] = [];
  for (const { id, state, label, error, progress, finishedAt, startedAt } of jobs) {
    const mediaId = mediaWorkId(id);
    const kind = id.split(":")[0];
    const [, owner, privacy] = id.split(":");
    if (kind === "trash") {
      if ((!admin && owner !== user.id) || (privacy === "private" && !user.secretMode)) continue;
    } else if (mediaId ? !titles.has(mediaId) : !admin || !["chart","reconnect","inspection","database","integrity"].includes(kind)) continue;
    if ((kind === "inspection" || kind === "integrity" || kind === "reconnect") && owner === "private" && !user.secretMode) continue;
    const links: Record<string, string> = { chart: "/discover/charts", inspection: "/settings#library-health",
      integrity: "/settings#file-integrity", database: "/settings#trash", trash: "/settings#trash" };
    const href = mediaId ? "/play/" + mediaId : links[kind] ?? "/settings#media-reconnect";
    const retry = admin && state === "failed" && ["preview","transcode","chart","cover"].includes(kind) ? "/api/work-center" : undefined;
    tasks.push({ id, label, state, href, retry, progress: state === "running" ? progress : undefined,
      diagnostic: admin && state === "failed" ? diagnosticLabel(error ?? "") : undefined, time: finishedAt ?? startedAt, detail: mediaId ? titles.get(mediaId) : undefined });
  }
  if (admin) {
    const backup = await getMediaBackupStatus();
    const progress = backup.progress;
    tasks.push({ id: "backup", label: "NAS 파일 백업", href: "/settings#media-file-backup",
      state: backup.running ? "running" : backup.error ? "failed" : backup.lastSuccess ? "done" : "idle",
      progress: backup.running && progress?.total ? Math.floor(100 * (progress.total - progress.pending) / progress.total) : undefined,
      detail: !backup.destination ? "백업 폴더 미설정" : backup.error ?? (progress ? "복사 " + progress.copied + "개 · 실패 " + progress.failed + "개" : "백업 준비"),
      time: backup.lastAttempt ? Date.parse(backup.lastAttempt) : undefined,
      retry: backup.error ? "/api/library/file-backup" : undefined });
  }
  return Response.json(tasks, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (user?.role !== "ADMIN") return forbidden();
  const body = await req.json().catch(() => null);
  const job = backgroundWorkStatus().find(item => item.id === body?.id && item.state === "failed");
  const invalid = () => Response.json({ error: "작업 상태가 변경되었습니다. 목록을 새로고침하세요." }, { status: 409 });
  if (!job) return invalid();
  if (job.id === "chart:week" || job.id === "chart:month") {
    void refreshChart(job.id === "chart:week" ? "week" : "month").catch(() => {});
    return Response.json({ status: "pending" });
  }
  const id = mediaWorkId(job.id);
  if (!id) return invalid();
  const media = await prisma.media.findFirst({ where: { id, AND: visibleMediaWhere(user) },
    select: { id: true, filePath: true, durationSec: true, fileSize: true, isHidden: true } });
  if (!media) return invalid();
  if (job.id.startsWith("cover:")) {
    const { generateMediaCover } = await import("@/lib/generate-media-cover");
    const image = await generateMediaCover(media, true);
    return image ? Response.json({ status: "ready" }) : Response.json({ error: "표지로 쓸 장면을 찾지 못했습니다." }, { status: 422 });
  }
  const status = job.id.startsWith("preview:") ? await requestPreview(media, true)
    : job.id.startsWith("transcode:") ? await (job.id.endsWith(":audio") ? requestAudioOnly(media, true)
      : requestLowQuality(media, true, job.id.endsWith(":480") ? 480 : 720)) : "unavailable";
  if (status === "busy") {
    return Response.json({ error: "다른 변환 작업이 진행 중입니다. 잠시 후 다시 시도하세요." }, { status: 429 });
  }
  return status === "unavailable" ? Response.json({ error: "원본 파일과 연결 상태를 확인하세요." }, { status: 409 }) : Response.json({ status });
}
