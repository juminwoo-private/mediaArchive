/** 번역·영상 변환·미리보기의 무거운 작업을 한 대기열에서 처리한다. */
type Work = { id: string; label: string; state: "queued" | "running" | "done" | "failed"; startedAt?: number; finishedAt?: number; error?: string };
const host = globalThis as unknown as { __archiveWork?: { chain: Promise<unknown>; jobs: Map<string, Work> } };
const work = host.__archiveWork ??= { chain: Promise.resolve(), jobs: new Map() };

export function scheduleWork<T>(id: string, label: string, action: () => Promise<T>): Promise<T> {
  const item: Work = { id, label, state: "queued" };
  work.jobs.set(id, item);
  const result = work.chain.catch(() => {}).then(async () => {
    item.state = "running"; item.startedAt = Date.now();
    try { const result = await action(); item.state = "done"; return result; }
    catch (error) { item.state = "failed"; item.error = error instanceof Error ? error.message : "작업 실패"; throw error; }
    finally { item.finishedAt = Date.now(); }
  });
  work.chain = result.catch(() => {});
  if (work.jobs.size > 100) for (const [key, value] of work.jobs) {
    if (value.finishedAt && work.jobs.size > 100) work.jobs.delete(key);
  }
  return result;
}

export function backgroundWorkStatus() { return [...work.jobs.values()].reverse(); }
