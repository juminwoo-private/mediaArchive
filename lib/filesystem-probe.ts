/** Limit request-side filesystem waits without loading application or database modules. */
export const PROBE_TIMEOUT_MS = 3000;

export function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function probeFileSystem<T>(work: Promise<T>) {
  return withTimeout(work, PROBE_TIMEOUT_MS, null);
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
