// 서버가 시작될 때 한 번 실행된다 — 서버 재시작 전에 남아 있던 다운로드 대기열을 이어서 처리
export async function register() {
  // Keep Node-only imports inside a statically removable branch for the Edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE === "phase-production-build") return;
    const { applyPendingRestore } = await import("@/scripts/restore-library.cjs");
    await applyPendingRestore();
    const { ensureServerOwnership } = await import("@/lib/server-runtime");
    await ensureServerOwnership();
    const { ensureMediaVisibilitySchema } = await import("@/lib/media-schema");
    await ensureMediaVisibilitySchema();
    const { recoverPendingTrash } = await import("@/lib/trash-files");
    await recoverPendingTrash().catch(() => console.warn("[trash] 파일 정리 기록을 불러오지 못했습니다."));
    const { startAutomaticBackups } = await import("@/lib/library-backups");
    startAutomaticBackups();
    const { startAutomaticMediaBackups } = await import("@/lib/media-backup-service");
    startAutomaticMediaBackups();
    const { startMusicChartUpdates } = await import("@/lib/music-charts");
    startMusicChartUpdates();
    const { startPersonCollection } = await import("@/lib/person-collection");
    startPersonCollection();
    const { kickQueue } = await import("@/lib/download-queue");
    kickQueue();
    const { scheduleLibrarySearchWarmup } = await import("@/lib/library-search");
    scheduleLibrarySearchWarmup({ delayMs: 2000 });
  }
}
