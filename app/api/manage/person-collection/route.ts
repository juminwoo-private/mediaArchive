import { getSessionUser, unauthorized, forbidden, notFound, isAdmin } from "@/lib/api-auth";
import { cleanName, matchKey } from "@/lib/media-db";
import { prisma } from "@/lib/prisma";
import { clearReviewQueue, restoreCleared, releaseExclusions, collectionOverview, collectionStatus, decideCandidates, excludedVideos, previewCollection, previewLiveCollection, recoverExcluded, undoIgnored, runCollection, saveCollection, setCollectionEnabled, startPersonCollection } from "@/lib/person-collection";
import { DiscoveryError } from "@/lib/discovery";
import { discoveryQuota, DiscoveryQuotaError } from "@/lib/discovery-quota";
import { exclusionLabels, parseCollectionConfig, type ExclusionReason } from "@/lib/person-collection-shared";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (!isAdmin(user)) return forbidden();
  const body = await request.json().catch(() => null);
  if (body?.action === "overview") startPersonCollection();
  if (body?.action === "overview") return Response.json(await collectionOverview());
  if (body?.action === "create") {
    const name = typeof body.name === "string" ? cleanName(body.name) : "";
    if (!name || name.length > 100) return Response.json({ error: "인물 이름을 확인해 주세요." }, { status: 400 });
    const person = await prisma.$transaction(async tx => {
      const people = await tx.person.findMany({ select: { name: true } });
      if (people.some(p => matchKey(p.name) === matchKey(name))) return null;
      return tx.person.create({ data: { name }, select: { id: true, name: true } });
    });
    return person ? Response.json({ ...person, count: 0 }) :
      Response.json({ error: "이미 등록된 인물입니다. 인물 목록에서 선택해 주세요." }, { status: 409 });
  }
  const personId = body?.personId;
  const person = typeof personId === "string" && personId
    ? await prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true } })
    : null;
  if (!person) {
    return notFound("인물을 찾을 수 없습니다.");
  }
  const error = (message: string, status = 400) => Response.json({ error: message }, { status });
  const reviewQuery = typeof body.reviewQuery === "string" ? body.reviewQuery.trim().slice(0, 100) : "";
  const reviewChannel = typeof body.reviewChannel === "string" ? body.reviewChannel.trim().slice(0, 300) : "";
  const reviewReason = typeof body.reviewReason === "string" ? body.reviewReason.trim().slice(0, 100) : "";
  const pageNumber = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 100_000 ? value : 0;
  const idPattern = /^[\w-]{11}$/;
  const tokenPattern = /^[a-f0-9-]{36}$/;
  const validReport = typeof body.reportId === "string" && tokenPattern.test(body.reportId) &&
    typeof body.reason === "string" && Object.hasOwn(exclusionLabels, body.reason);
  let notice = "";
  let undoToken = "";
  switch (body.action) {
    case "status": break;
    case "preview":
    case "previewLive":
    case "save": {
      let config;
      try { config = parseCollectionConfig(body.config); }
      catch (e) { return error((e as Error).message); }
      if (body.action === "preview") {
        const result = await previewCollection(person.id, person.name, config);
        const liveAvailable = result.scanned === 0 && Boolean(process.env.YOUTUBE_API_KEY?.trim()) &&
          (await discoveryQuota()).youtube.available;
        return Response.json({ ...result, liveAvailable }, { headers: { "Cache-Control": "no-store" } });
      }
      if (body.action === "previewLive") {
        try {
          return Response.json(await previewLiveCollection(person.id, person.name, config), { headers: { "Cache-Control": "no-store" } });
        } catch (cause) {
          if (cause instanceof DiscoveryQuotaError) return error(cause.message, 429);
          if (cause instanceof DiscoveryError) return error(cause.message, cause.status);
          throw cause;
        }
      }
      await saveCollection(personId, user.id, config);
      if (config.enabled) startPersonCollection(true);
      notice = config.enabled ? "설정 저장 완료 · 검색 대기 중" : "설정 저장 완료 · 일시 정지 유지";
      break;
    }
    case "pause":
    case "resume": {
      const enabled = body.action === "resume";
      if (!await setCollectionEnabled(personId, user.id, enabled)) return error("먼저 수집 설정을 저장해 주세요.", 409);
      if (enabled) startPersonCollection(true);
      notice = enabled ? "수집을 재개했습니다." : "수집을 일시 정지했습니다.";
      break;
    }
    case "run":
      if (!await runCollection(personId, true)) return error("수집을 먼저 켜거나 진행 중인 검색이 끝난 후 다시 시도해 주세요.", 409);
      startPersonCollection(true);
      break;
    case "restoreCleared": {
      const restored = await restoreCleared(personId);
      notice = "검토 항목 " + restored + "개를 복원했습니다.";
      break;
    }
    case "releaseExclusions": {
      if (!Number.isSafeInteger(body.expected) || body.expected < 1) return error("제외 건수를 확인해 주세요.");
      const released = await releaseExclusions(personId, body.expected);
      if (released) startPersonCollection(true);
      notice = released ? "제외를 해제했습니다. 다음 수집 때 기준일부터 다시 찾습니다."
        : "제외 목록이 변경됐습니다. 건수를 다시 확인해 주세요.";
      break;
    }
    case "clearReviews": {
      if (reviewQuery || reviewChannel || reviewReason) return error("검색을 초기화한 뒤 목록을 비워 주세요.");
      if (typeof body.reviewVersion !== "string" || !/^[a-f0-9]{64}$/.test(body.reviewVersion)) {
        return error("삭제할 검토 목록을 확인해 주세요.");
      }
      const removed = await clearReviewQueue(personId, body.reviewVersion);
      notice = removed === null ? "목록이 변경되어 삭제하지 않았습니다. 갱신된 목록을 확인해 주세요."
        : "검토 항목 " + removed + "개를 비웠습니다. 다시 복원할 수 있습니다.";
      break;
    }
    case "excluded": {
      if (!validReport) return error("수집 보고서와 제외 사유를 확인해 주세요.");
      return Response.json(await excludedVideos(personId, body.reportId, body.reason as ExclusionReason, pageNumber(body.page)),
        { headers: { "Cache-Control": "no-store" } });
    }
    case "recoverExcluded": {
      if (!validReport || typeof body.videoId !== "string" || !idPattern.test(body.videoId)) return error("제외 영상 정보를 확인해 주세요.");
      const recovered = await recoverExcluded(personId, body.reportId, body.reason as ExclusionReason, body.videoId);
      if (!recovered) return error("이미 처리했거나 다시 검토할 수 없는 영상입니다.", 409);
      notice = "제외 영상을 검토 목록으로 보냈습니다.";
      break;
    }
    case "undoIgnore": {
      if (typeof body.undoToken !== "string" || !tokenPattern.test(body.undoToken)) return error("실행 취소 요청을 확인해 주세요.");
      const count = await undoIgnored(personId, body.undoToken);
      notice = count ? `제외한 영상 ${count}개를 검토 목록에 복원했습니다.` : "복원할 수 있는 영상이 없습니다.";
      break;
    }
    case "approve":
    case "ignore": {
      const ids: unknown[] = Array.isArray(body.videoIds) ? body.videoIds : [body.videoId];
      if (!ids.length || ids.length > 30 || !ids.every((id): id is string => typeof id === "string" && idPattern.test(id))) {
        return error("올바른 영상 ID를 1~30개 선택해 주세요.");
      }
      const outcome = await decideCandidates(personId, [...new Set(ids)], body.action === "approve", user.id);
      undoToken = outcome.undoToken;
      notice = [
        outcome.saved ? `등록 ${outcome.saved}개` : "",
        outcome.ignored ? `제외 ${outcome.ignored}개` : "",
        outcome.duplicate ? `중복 ${outcome.duplicate}개` : "",
        outcome.missing ? `이미 처리 ${outcome.missing}개` : "",
      ].filter(Boolean).join(" · ");
      break;
    }
    default: return error("지원하지 않는 요청입니다.");
  }
  return Response.json({ ...await collectionStatus(personId, reviewQuery, reviewChannel, reviewReason, pageNumber(body.reviewPage), pageNumber(body.reportPage)), notice, undoToken }, { headers: { "Cache-Control": "no-store" } });
}
