/** 번역·영상 변환·미리보기의 무거운 작업을 한 대기열에서 처리한다. */
// Only allow known diagnostic codes to leave the server. Raw errors may contain paths or URLs.
export function workDiagnostic(error: unknown) {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code && ["EACCES", "EPERM", "ENOENT", "ENOSPC", "ETIMEDOUT", "EBUSY", "EIO", "P2028", "P1008"].includes(code)) return code;
  return "FAILED";
}
type Work = { id: string; label: string; state: "queued" | "running" | "done" | "failed" | "canceled"; progress?: number; startedAt?: number; finishedAt?: number; error?: string };
const host = globalThis as unknown as { __archiveWork?: { chain: Promise<unknown>; jobs: Map<string, Work> } };
const work = host.__archiveWork ??= { chain: Promise.resolve(), jobs: new Map() };

const logHost = globalThis as typeof globalThis & { archiveFailures?: Work[] };
const failures = logHost.archiveFailures ??= [];
function finish(item: Work) {
  item.finishedAt = Date.now();
  if (item.state !== "failed") return;
  failures.unshift({ ...item });
  failures.length = Math.min(30, failures.length);
}

export function reportWorkProgress(id: string, percent: number) {
  const item = work.jobs.get(id);
  if (item?.state === "running" && Number.isFinite(percent)) item.progress = Math.min(100, Math.max(0, Math.floor(percent)));
}

export function workFailures() { return failures.slice(); }

export function scheduleWork<T>(id: string, label: string, action: () => Promise<T>): Promise<T> {
  const item: Work = { id, label, state: "queued" };
  work.jobs.set(id, item);
  const result = work.chain.catch(() => {}).then(async () => {
    item.state = "running"; item.startedAt = Date.now();
    try { const result = await action(); item.state = "done"; return result; }
    catch (error) { item.state = "failed"; item.error = workDiagnostic(error); throw error; }
    finally { finish(item); }
  });
  work.chain = result.catch(() => {});
  if (work.jobs.size > 100) for (const [key, value] of work.jobs) {
    if (value.finishedAt && work.jobs.size > 100) work.jobs.delete(key);
  }
  return result;
}

// Observe independent I/O without blocking the serial transcoding queue.
export async function observeWork<T>(id: string, label: string, action: () => Promise<T>, failed?: (result: T) => boolean) {
  const item: Work = { id, label, state: "running", startedAt: Date.now() };
  work.jobs.delete(id);
  work.jobs.set(id, item);
  try {
    const result = await action();
    const canceled = result && typeof result === "object" && "canceled" in result && result.canceled === true;
    item.state = canceled ? "canceled" : failed?.(result) ? "failed" : "done";
    return result;
  } catch (error) {
    item.state = "failed";
    item.error = workDiagnostic(error);
    throw error;
  } finally {
    finish(item);
    for (const [key, value] of work.jobs) {
      if (work.jobs.size <= 100) break;
      if (value.finishedAt) work.jobs.delete(key);
    }
  }
}

export function backgroundWorkStatus() { return [...work.jobs.values()].reverse(); }
