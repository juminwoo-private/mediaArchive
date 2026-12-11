"use client";

import Link from "next/link";
import Icon from "@/components/Icon";
import DownloadList from "@/components/DownloadList";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import { refreshDownloads, useDownloads } from "@/lib/use-downloads";

export default function DownloadsPage() {
  const session = useSession();
  const toast = useToast();
  const { jobs, active, paused, storageProblem, loaded } = useDownloads(Boolean(session));
  const finished = jobs.length - active;
  const running = jobs.some(j => j.status === "RUNNING");

  const togglePaused = async () => {
    const res = await fetch("/api/downloads", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: !paused }),
    }).catch(() => null);
    if (!res?.ok) {
      toast("대기열 상태를 바꾸지 못했습니다.", "error");
      return;
    }
    toast(paused ? "대기열을 다시 시작했습니다." : running ? "지금 받는 영상까지만 받고 멈춥니다." : "대기열을 멈췄습니다.", "success");
    await refreshDownloads();
  };

  const clearFinished = async () => {
    const res = await fetch("/api/downloads", { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      toast("목록을 정리하지 못했습니다.", "error");
      return;
    }
    toast("끝난 작업을 목록에서 지웠습니다.", "success");
    await refreshDownloads();
  };

  if (session === null) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon"><Icon name="lock" size={28} /></div>
        <h1 className="empty-state-title">로그인이 필요합니다</h1>
        <p className="empty-state-desc">다운로드 목록을 보려면 먼저 로그인해 주세요.</p>
        <div className="empty-state-actions">
          <Link href="/login" className="btn btn-primary"><Icon name="logIn" size={16} />로그인</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page-narrow">
      <div className="page-header">
        <div>
          <h1 className="page-title">다운로드</h1>
          <p className="page-subtitle">
            {active > 0 ? `${active}개 ${paused && !running ? "남음" : "진행 중"} · ` : ""}
            {paused ? (running ? "지금 받는 영상까지만 받고 멈춥니다." : "대기열이 멈춰 있습니다.") : "창을 닫아도 서버에서 계속 받습니다."}
          </p>
        </div>
        <div className="page-header-actions">
          {(active > 0 || paused) && (
            <button type="button" className="btn btn-secondary" onClick={togglePaused}>
              <Icon name={paused ? "play" : "pause"} size={16} />
              {paused ? "다시 시작" : "일시정지"}
            </button>
          )}
          {finished > 0 && (
            <button type="button" className="btn btn-ghost" onClick={clearFinished}>
              <Icon name="trash" size={16} />
              끝난 작업 지우기
            </button>
          )}
          <Link href="/add" className="btn btn-primary">
            <Icon name="plus" size={17} strokeWidth={2.5} />
            영상 추가
          </Link>
        </div>
      </div>

      {storageProblem && (
        <div className="alert alert-warning" role="status">
          <Icon name="alertCircle" size={18} />
          <div className="alert-body">{storageProblem}. 연결되면 대기 중인 영상을 자동으로 이어서 받습니다.</div>
        </div>
      )}

      {!loaded ? (
        <div className="stack" aria-busy="true" aria-label="불러오는 중">
          {[0, 1, 2].map(i => <div key={i} className="skeleton" style={{ height: 84, borderRadius: 14 }} />)}
        </div>
      ) : jobs.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="download" size={28} /></div>
          <h2 className="empty-state-title">다운로드 기록이 없습니다</h2>
          <p className="empty-state-desc">영상 링크를 추가하면 여기에서 진행 상황을 확인할 수 있습니다.</p>
        </div>
      ) : (
        <DownloadList jobs={jobs} />
      )}
    </div>
  );
}
