import { safePlaybackReturn } from "@/lib/library-navigation";

export function activeNavHref(pathname: string, search?: Pick<URLSearchParams, "get">): string {
  const section = pathname.split("/")[1];
  if (section === "persons" || section === "mindmap") return "/library";
  if (section === "compare") return "/discover";
  if (section !== "play") return "/" + section;

  const savedReturn = safePlaybackReturn(search?.get("return"));
  if (savedReturn) return "/" + savedReturn.split(/[/?]/)[1];

  const from = search?.get("from");
  if (from === "playlist" || from === "playlists" || search?.get("list")) return "/playlists";
  if (from === "library") return "/library";
  if (from === "home") return "/";
  if (from === "shorts" || from === "discover" || from === "lookbook" || from === "versus") return "/" + from;
  return search?.get("person") ? "/library" : "/";
}
