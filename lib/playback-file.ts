import { inspectAllowedMediaPath } from "@/lib/allowed-paths";
import { resolveMediaPath } from "@/lib/media-files";
import { networkShareRoot, inspectFile } from "@/lib/media-file-state";
import { isFolderReachable } from "@/lib/media-storage";

// A missing file on an accessible share needs relinking. A disconnected share needs retrying.
export async function playbackFileState(filePath: string, fresh = false) {
  if (!filePath.trim() || /^https?:\/\//i.test(filePath)) return "link";
  const root = networkShareRoot(resolveMediaPath(filePath));
  if (root && !await isFolderReachable(root, fresh)) return "unavailable";
  const check = await inspectAllowedMediaPath();
  const resolved = await check(filePath);
  if (resolved.kind !== "available") return resolved.kind;
  const state = await inspectFile(resolved.path);
  return state.kind === "present" ? "available" : state.kind;
}
