import type { A2uiMessage } from "@a2ui/web_core/v0_9";
import { CURATOR_CATALOG_ID } from "./schema";

export const CURATOR_SNAPSHOT_STORAGE_KEY = "mediaArchive:a2ui-curator-snapshot:v1";
const MAX_REPLAY_TAIL = 15;

export interface CuratorActionLogEntry {
  timestamp: string;
  name: string;
  context: Record<string, unknown>;
}

export interface SavedCuratorSnapshot {
  version: 1;
  sessionKey: string;
  prompt: string;
  replayMessages: A2uiMessage[];
  protocolLog: A2uiMessage[];
  actionLog: CuratorActionLogEntry[];
  scrollY?: number;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasFullSurfaceUpdate(messages: A2uiMessage[]): boolean {
  const hasComponents = messages.some(m => "updateComponents" in m);
  const hasRootData = messages.some(m => "updateDataModel" in m && m.updateDataModel.path === "/");
  return hasComponents && hasRootData;
}

/**
 * 뒤로 가기 후 재방문 시 동일 A2UI 서피스를 즉시 복원할 수 있도록
 * 항상 `createSurface`를 선두에 두고 전체 교체/부분 갱신 메시지를 정리해 유지한다.
 */
export function mergeReplayMessages(
  prev: A2uiMessage[],
  incoming: A2uiMessage[],
  surfaceId: string,
): A2uiMessage[] {
  if (incoming.length === 0) return prev;

  const incomingCreate = incoming.find(m => "createSurface" in m);
  const prevCreate = prev.find(m => "createSurface" in m);
  const createMessage: A2uiMessage = incomingCreate ?? prevCreate ?? {
    version: "v0.9",
    createSurface: {
      surfaceId,
      catalogId: CURATOR_CATALOG_ID,
      sendDataModel: false,
    },
  };

  const incomingBody = incoming.filter(m => !("createSurface" in m));
  if (hasFullSurfaceUpdate(incomingBody)) {
    return [createMessage, ...incomingBody];
  }

  const prevBody = prev.filter(m => !("createSurface" in m));
  const combinedBody = [...prevBody, ...incomingBody].slice(-MAX_REPLAY_TAIL);
  return [createMessage, ...combinedBody];
}

export function parseCuratorSnapshot(
  raw: string | null,
  expectedSessionKey: string,
): SavedCuratorSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isObjectRecord(parsed)) return null;
    if (parsed.version !== 1 || parsed.sessionKey !== expectedSessionKey) return null;
    if (!Array.isArray(parsed.replayMessages) || parsed.replayMessages.length === 0) return null;

    const replayMessages = parsed.replayMessages.filter(isObjectRecord) as A2uiMessage[];
    if (replayMessages.length === 0) return null;

    const protocolLog = Array.isArray(parsed.protocolLog)
      ? (parsed.protocolLog.filter(isObjectRecord) as A2uiMessage[]).slice(0, 24)
      : [];

    const actionLog: CuratorActionLogEntry[] = Array.isArray(parsed.actionLog)
      ? parsed.actionLog
          .filter(isObjectRecord)
          .filter((entry): entry is Record<string, unknown> => typeof entry.name === "string")
          .slice(0, 12)
          .map(entry => ({
            timestamp: typeof entry.timestamp === "string" ? entry.timestamp : "",
            name: String(entry.name),
            context: isObjectRecord(entry.context) ? entry.context : {},
          }))
      : [];

    const scrollY = typeof parsed.scrollY === "number" && Number.isFinite(parsed.scrollY) && parsed.scrollY >= 0
      ? parsed.scrollY
      : undefined;

    return {
      version: 1,
      sessionKey: expectedSessionKey,
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : "",
      replayMessages,
      protocolLog,
      actionLog,
      ...(scrollY !== undefined ? { scrollY } : {}),
    };
  } catch {
    return null;
  }
}
