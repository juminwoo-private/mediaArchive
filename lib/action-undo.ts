import { randomUUID } from "node:crypto";
import type { WatchProgress, PlaylistItem } from "@prisma/client";

type Change =
  | { kind: "progress"; mediaId: string; previous: WatchProgress | null; version: Date | null }
  | { kind: "playlist"; item: PlaylistItem }
  | { kind: "hide"; mediaId: string };
type Pending = { userId: string; expires: number; change: Change };

// One-use receipts for the local server. Never send a hidden ID or old watch history to the browser.
const scope = globalThis as typeof globalThis & { archiveUndo?: Map<string, Pending> };
const pending = scope.archiveUndo ??= new Map<string, Pending>();
const lifetime = 30_000;

export function rememberChange(userId: string, change: Change) {
  const key = randomUUID();
  if (pending.size >= 1000) pending.delete(pending.keys().next().value!);
  pending.set(key, { userId, expires: Date.now() + lifetime, change });
  setTimeout(() => pending.delete(key), lifetime).unref();
  return key;
}

export function takeChange(userId: string, key: string) {
  const receipt = pending.get(key);
  if (!receipt || receipt.userId !== userId) return;
  pending.delete(key);
  if (receipt.expires > Date.now()) return receipt.change;
}

export function invalidateHide(mediaId: string) {
  for (const [id, { change }] of pending) {
    if (change.kind === "hide" && change.mediaId === mediaId) pending.delete(id);
  }
}
