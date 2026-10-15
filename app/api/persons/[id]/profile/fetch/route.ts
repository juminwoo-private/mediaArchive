import { NextResponse } from "next/server";
import { forbidden, getSessionUser, isAdmin } from "@/lib/api-auth";
import { fetchNamuProfile, normalizeNamuUrl } from "@/lib/namu-wiki";

export const dynamic = "force-dynamic";

/** 나무위키 문서에서 소개·프로필 표·사진 주소를 가져와 돌려준다 (관리자). 저장은 하지 않고 편집 화면에 채운다 */
export async function POST(req: Request) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 가져올 수 있습니다");
  const body = await req.json().catch(() => null);
  const wikiUrl = normalizeNamuUrl(String(body?.wikiUrl ?? ""));
  if (!wikiUrl) return NextResponse.json({ error: "https://namu.wiki/w/… 형식의 나무위키 문서 주소를 넣어 주세요" }, { status: 400 });
  try {
    return NextResponse.json({ wikiUrl, ...(await fetchNamuProfile(wikiUrl)) });
  } catch (error) {
    const message = error instanceof Error && !/fetch failed|aborted|timeout/i.test(error.message) ? error.message : "나무위키에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
