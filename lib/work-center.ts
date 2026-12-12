export function diagnosticLabel(code: string) {
  const hints: Record<string, string> = {
    EACCES: "저장소 접근 권한 확인", EPERM: "파일 권한 또는 잠금 확인", EBUSY: "파일이 사용 중입니다",
    ENOENT: "원본 또는 폴더 위치 확인", ENOSPC: "저장 공간 부족", EIO: "디스크 읽기·쓰기 오류",
    ETIMEDOUT: "저장소 응답 지연", P2028: "DB 작업 시간 초과", P1008: "DB 응답 지연",
  };
  return Object.hasOwn(hints, code) ? hints[code] + " (" + code + ")" : "작업 설정과 저장소 상태를 확인하세요.";
}
export type TaskView = {
  id: string; label: string; state: "running" | "queued" | "done" | "failed" | "canceled" | "idle";
  diagnostic?: string; detail?: string; href: string; retry?: string; progress?: number; time?: number;
};

export const taskRank = { running: 0, queued: 1, failed: 2, done: 3, canceled: 4, idle: 5 };
export function sortTasks(a: TaskView, b: TaskView) {
  return taskRank[a.state] - taskRank[b.state] || (b.time ?? 0) - (a.time ?? 0);
}

export function mediaWorkId(id: string) {
  const [kind, mediaId] = id.split(":");
  return ["preview", "cover", "transcode", "subtitles"].includes(kind) && mediaId ? mediaId : null;
}
