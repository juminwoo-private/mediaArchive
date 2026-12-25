/** Limit request-side filesystem waits without loading application or database modules. */
// NAS에 파일을 올리는 중이면 파일 하나 확인도 3~6초 걸린다(12-25 측정). 3초로는 느린 NAS를 끊긴 것으로 봐 재생이 막혔다.
// 재생기가 답을 기다리는 시간(VideoPlayer AVAILABILITY_TIMEOUT_MS 12초)보다는 짧아야 한다
export const PROBE_TIMEOUT_MS = 10_000;

export function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function probeFileSystem<T>(work: Promise<T>) {
  return withTimeout(work, PROBE_TIMEOUT_MS, null);
}

/**
 * 폴더 목록 읽기는 파일 하나 확인보다 오래 걸린다. NAS 공유 폴더에 파일이 수백 개면 4~5초 걸려(12-21 측정, 428개)
 * 올리는 중이면 더 느려지므로 따로 길게 기다린다. 비동기라 기다리는 동안 서버가 멈추지는 않는다
 */
export const LIST_TIMEOUT_MS = 30_000;
export function probeListing<T>(work: Promise<T>) {
  return withTimeout(work, LIST_TIMEOUT_MS, null);
}

export type FileSystemResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "missing" | "forbidden" | "unavailable" };

const TRANSIENT_CODES = new Set([
  "EAGAIN", "EBUSY", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EHOSTDOWN",
  "EHOSTUNREACH", "EIO", "ENETDOWN", "ENETRESET", "ENETUNREACH", "ENOTCONN", "ETIMEDOUT",
]);

export async function inspectFileSystem<T>(work: Promise<T>, target: string, probe = probeFileSystem): Promise<FileSystemResult<T>> {
  const result = await probe(work.then(
    (value): FileSystemResult<T> => ({ kind: "ok", value }),
    (error: NodeJS.ErrnoException): FileSystemResult<T> => {
      const code = error?.code ?? "";
      if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return { kind: "missing" };
      if (code === "EACCES" || code === "EPERM" || code === "ELOOP") return { kind: "forbidden" };
      if (TRANSIENT_CODES.has(code) || (code === "UNKNOWN" && /^[\\/]{2}[^\\/]/.test(target))) return { kind: "unavailable" };
      return { kind: "forbidden" };
    },
  ));
  return result ?? { kind: "unavailable" };
}

/** SMB may report ENOENT when a previously accepted share has disconnected. */
export async function checkMissingShare<T>(
  result: FileSystemResult<T>, share: string | null,
  stat: (target: string) => Promise<unknown>, probe = probeFileSystem,
): Promise<FileSystemResult<T>> {
  if (result.kind !== "missing" || !share) return result;
  const status = await inspectFileSystem(stat(share), share, probe);
  if (status.kind === "missing" || status.kind === "unavailable") return { kind: "unavailable" };
  return status.kind === "forbidden" ? status : result;
}
