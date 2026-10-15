// 서버가 시작될 때 한 번 실행된다 — 서버 재시작 전에 남아 있던 다운로드 대기열을 이어서 처리
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { ensureMediaVisibilitySchema } = await import("@/lib/media-schema");
  await ensureMediaVisibilitySchema();
  const { kickQueue } = await import("@/lib/download-queue");
  kickQueue();
}
