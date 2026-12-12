import { getSessionUser, unauthorized, forbidden, notFound, isAdmin } from "@/lib/api-auth";
import { cleanName, matchKey } from "@/lib/media-db";
import { prisma } from "@/lib/prisma";
import { clearReviewQueue, restoreCleared, releaseExclusions, collectionOverview, collectionStatus, decideCandidate, runCollection, saveCollection, setCollectionEnabled, startPersonCollection } from "@/lib/person-collection";
import { parseCollectionConfig } from "@/lib/person-collection-shared";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  if (!isAdmin(user)) return forbidden();
  const body = await request.json().catch(() => null);
  if (body?.action === "overview" || body?.action === "status") startPersonCollection();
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
  if (!personId || typeof personId !== "string" || !await prisma.person.findUnique({ where: { id: personId }, select: { id: true } })) {
    return notFound("인물을 찾을 수 없습니다.");
  }
  const error = (message: string, status = 400) => Response.json({ error: message }, { status });
  const reviewQuery = typeof body.reviewQuery === "string" ? body.reviewQuery.trim().slice(0, 100) : "";
  let notice = "";
  switch (body.action) {
    case "status": break;
    case "save": {
      let config;
      try { config = parseCollectionConfig(body.config); }
      catch (e) { return error((e as Error).message); }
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
      if (reviewQuery) return error("검색을 초기화한 뒤 목록을 비워 주세요.");
      if (typeof body.reviewVersion !== "string" || !/^[a-f0-9]{64}$/.test(body.reviewVersion)) {
        return error("삭제할 검토 목록을 확인해 주세요.");
      }
      const removed = await clearReviewQueue(personId, body.reviewVersion);
      notice = removed === null ? "목록이 변경되어 삭제하지 않았습니다. 갱신된 목록을 확인해 주세요."
        : "검토 항목 " + removed + "개를 비웠습니다. 다시 복원할 수 있습니다.";
      break;
    }
    case "approve":
    case "ignore": {
      if (typeof body.videoId !== "string" || !/^[\w-]{11}$/.test(body.videoId)) return error("영상 ID가 올바르지 않습니다.");
      const outcome = await decideCandidate(personId, body.videoId, body.action === "approve", user.id);
      notice = outcome === "saved" ? "보관함에 등록했습니다." : outcome === "ignored" ? "후보에서 제외했습니다." :
        outcome === "duplicate" ? "이미 처리된 영상이라 건너뛰었습니다." : "이미 처리된 후보입니다.";
      break;
    }
    default: return error("지원하지 않는 요청입니다.");
  }
  return Response.json({ ...await collectionStatus(personId, reviewQuery), notice }, { headers: { "Cache-Control": "no-store" } });
}
