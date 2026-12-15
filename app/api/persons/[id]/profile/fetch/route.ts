import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import {
  fetchNamuProfile,
  normalizeNamuUrl,
  normalizeWikiUrl,
  normalizeWikipediaUrl,
  parseNamuHtmlProfile,
} from "@/lib/namu-wiki";
import { fetchWikipediaProfileByQuery, fetchWikipediaProfileByUrl } from "@/lib/wikipedia-profile";

export const dynamic = "force-dynamic";

/** 위키백과 API, 나무위키 HTML 붙여넣기, 또는 나무위키 주소에서 프로필 정보를 가져온다 (관리자). */
export async function POST(req: Request) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 가져올 수 있습니다");
  const body = await req.json().catch(() => null);
  const rawHtml = typeof body?.html === "string" ? body.html.trim() : "";
  const rawUrl = String(body?.wikiUrl ?? "").trim();
  const rawSource = typeof body?.source === "string" ? body.source : "";

  try {
    if (rawHtml) {
      const { detectedWikiUrl, ...profile } = await parseNamuHtmlProfile(rawHtml);
      const wikiUrl = normalizeWikiUrl(rawUrl) ?? detectedWikiUrl ?? "";
      return NextResponse.json({ wikiUrl, source: "namu-html", ...profile });
    }

    if (rawSource === "wikipedia") {
      const query = String(body?.query ?? rawUrl).trim();
      const wpUrl = normalizeWikipediaUrl(query);
      if (wpUrl) return NextResponse.json({ source: "wikipedia", ...(await fetchWikipediaProfileByUrl(wpUrl)) });
      if (!query) return NextResponse.json({ error: "검색할 인물 이름이나 위키백과 주소를 넣어 주세요" }, { status: 400 });
      return NextResponse.json({ source: "wikipedia", ...(await fetchWikipediaProfileByQuery(query)) });
    }

    const wpUrl = normalizeWikipediaUrl(rawUrl);
    if (wpUrl) {
      return NextResponse.json({ source: "wikipedia", ...(await fetchWikipediaProfileByUrl(wpUrl)) });
    }

    const wikiUrl = normalizeNamuUrl(rawUrl);
    if (!wikiUrl) {
      return NextResponse.json({ error: "https://ko.wikipedia.org/wiki/… 또는 https://namu.wiki/w/… 형식의 문서 주소를 넣어 주세요" }, { status: 400 });
    }
    return NextResponse.json({ wikiUrl, source: "namu", ...(await fetchNamuProfile(wikiUrl)) });
  } catch (error) {
    const message = error instanceof Error && !/fetch failed|aborted|timeout/i.test(error.message)
      ? error.message
      : "위키 문서에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
