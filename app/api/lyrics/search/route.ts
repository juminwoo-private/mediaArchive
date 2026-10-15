import { getSessionUser, unauthorized } from "@/lib/api-auth";
import { LyricsSearchError, searchLyrics } from "@/lib/lyrics-search";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!await getSessionUser()) return unauthorized();
  try {
    const results = await searchLyrics(new URL(req.url).searchParams.get("q") ?? "");
    return Response.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const failure = error instanceof LyricsSearchError ? error : new LyricsSearchError("가사를 검색하지 못했습니다.");
    return Response.json({ error: failure.message, retryAfter: failure.retryAfter }, { status: failure.status, headers: { "Cache-Control": "private, no-store", ...(failure.retryAfter ? { "Retry-After": String(failure.retryAfter) } : {}) } });
  }
}
