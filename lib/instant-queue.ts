export const INSTANT_QUEUE_LIMIT = 100;

export function sanitizeQueueIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 120))].slice(0, INSTANT_QUEUE_LIMIT);
}

export function addInstantQueueItem(ids: string[], id: string, position: "next" | "end"): string[] {
  const rest = ids.filter(item => item !== id);
  if (position === "next") return [id, ...rest].slice(0, INSTANT_QUEUE_LIMIT);
  return ids.includes(id) ? ids : [...ids, id].slice(0, INSTANT_QUEUE_LIMIT);
}
