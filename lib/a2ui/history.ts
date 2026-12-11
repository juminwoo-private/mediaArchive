import type { CuratorMode } from "./schema";

export const MAX_CURATOR_HISTORY = 20;

export interface CuratorHistoryItem {
  id: string;
  prompt: string;
  mode: CuratorMode;
  total: number;
  askedAt: string;
}

export function curatorHistoryKey(sessionKey: string): string {
  return `mediaArchive:a2ui-curator-history:v1:${sessionKey}`;
}

function normalizePromptKey(prompt: string): string {
  return prompt.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function recordCuratorHistory(
  prev: CuratorHistoryItem[],
  entry: { prompt: string; mode?: CuratorMode; total?: number; askedAt?: string },
): CuratorHistoryItem[] {
  const cleanedPrompt = entry.prompt.trim().replace(/\s+/g, " ");
  if (!cleanedPrompt) return prev;

  const key = normalizePromptKey(cleanedPrompt);
  const nextItem: CuratorHistoryItem = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    prompt: cleanedPrompt,
    mode: entry.mode === "lookbook" ? "lookbook" : "media",
    total: typeof entry.total === "number" && Number.isFinite(entry.total) && entry.total >= 0
      ? Math.floor(entry.total)
      : 0,
    askedAt: entry.askedAt ?? new Date().toISOString(),
  };

  const filtered = prev.filter(item => normalizePromptKey(item.prompt) !== key);
  return [nextItem, ...filtered].slice(0, MAX_CURATOR_HISTORY);
}

export function removeCuratorHistoryItem(prev: CuratorHistoryItem[], id: string): CuratorHistoryItem[] {
  return prev.filter(item => item.id !== id);
}

export function parseCuratorHistory(raw: string | null): CuratorHistoryItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: CuratorHistoryItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      if (typeof obj.id !== "string" || typeof obj.prompt !== "string" || !obj.prompt.trim()) continue;
      items.push({
        id: obj.id,
        prompt: obj.prompt.trim(),
        mode: obj.mode === "lookbook" ? "lookbook" : "media",
        total: typeof obj.total === "number" && Number.isFinite(obj.total) && obj.total >= 0 ? Math.floor(obj.total) : 0,
        askedAt: typeof obj.askedAt === "string" ? obj.askedAt : "",
      });
      if (items.length >= MAX_CURATOR_HISTORY) break;
    }
    return items;
  } catch {
    return [];
  }
}
