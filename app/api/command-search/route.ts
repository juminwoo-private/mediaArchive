import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/api-auth";
import { COMMAND_QUERY_LIMIT } from "@/lib/command-search-shared";
import { searchCommands } from "@/lib/command-search";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim().slice(0, COMMAND_QUERY_LIMIT) ?? "";
  const results = query && query !== "#" ? await searchCommands(query, await getSessionUser()) : [];
  return NextResponse.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
}
