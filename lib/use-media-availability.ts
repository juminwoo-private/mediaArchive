"use client";

import { useEffect, useState } from "react";

export type UnavailableMedia = "missing" | "offline";
type Status = { fileAvailability?: UnavailableMedia; backupComplete?: boolean };
const EMPTY: Record<string, Status> = {};
const BATCH_SIZE = 32;

export function useMediaAvailability(mediaIds: string[], sessionKey: string | undefined) {
  const scope = sessionKey ? [...new Set(mediaIds)].join(",") : "";
  const [result, setResult] = useState({ scope: "", sessionKey: "", statuses: EMPTY });
  useEffect(() => {
    if (!scope || !sessionKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const ids = scope.split(",");
      let statuses = EMPTY;
      for (let offset = 0; offset < ids.length && !controller.signal.aborted; offset += BATCH_SIZE) {
        const batch = ids.slice(offset, offset + BATCH_SIZE).join(",");
        try {
          const response = await fetch(`/api/library/availability?ids=${encodeURIComponent(batch)}`, { signal: controller.signal });
          if (!response.ok) break;
          const { states, backedUp } = await response.json() as { states: Record<string, UnavailableMedia>; backedUp: string[] };
          if (controller.signal.aborted) return;
          statuses = { ...statuses };
          for (const [id, fileAvailability] of Object.entries(states)) statuses[id] = { fileAvailability };
          for (const id of backedUp) statuses[id] = { ...statuses[id], backupComplete: true };
          setResult({ scope, sessionKey, statuses });
        } catch {
          // Availability remains unknown for batches that cannot be checked.
          break;
        }
      }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scope, sessionKey]);
  return result.scope === scope && result.sessionKey === sessionKey ? result.statuses : EMPTY;
}
