"use client";
import { useEffect, useState } from "react";
import { useSession } from "@/app/providers";

type Info = {
  production: boolean;
  failures: { id: string; label: string; time: number; error: string }[];
  root: string; dataDirectory: string; databasePath: string | null; mediaDirectory: string;
  backupDirectory: string; port: string; databaseExists: boolean;
  tools: { whisper: boolean; gemini: boolean; ytDlp: boolean };
  backups: { name: string; createdAt: string; bytes: number }[];
  work: { id: string; label: string; state: string; error?: string }[];
};
const labels: Record<string, string> = { queued: "대기", running: "진행 중", done: "완료", failed: "실패", canceled: "취소" };
export default function SystemStatus() {
  const session = useSession();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (session?.role !== "ADMIN") return;
    let alive = true;
    const refresh = async () => {
      if (document.hidden) return;
      try { const res = await fetch("/api/system", { cache: "no-store" }); if (!res.ok) throw new Error("서버 상태를 읽지 못했습니다"); const data: Info = await res.json(); if (alive) { setInfo(data); setError(""); } }
      catch (e) { if (alive) setError(e instanceof Error ? e.message : "연결 오류"); }
    };
    void refresh(); const timer = setInterval(() => void refresh(), 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [session?.role, session?.secretMode]);
  if (session?.role !== "ADMIN") return null;
  return <section className="card" aria-labelledby="system-status-title">
    <div className="card-header"><div><h2 className="card-title" id="system-status-title">서버·작업 상태</h2><p className="card-desc">현재 사용하는 데이터 위치와 연결된 도구입니다.</p></div></div>
    <div className="card-body stack">
      {error && <p role="alert">{error}</p>}
      {info ? <>
        <dl className="stack">{[["실행 모드", info.production ? "운영" : "개발"], ["코드 폴더", info.root], ["데이터 폴더", info.dataDirectory], ["사용 중인 DB", info.databasePath || "미설정"], ["사진·자막 폴더", info.mediaDirectory], ["백업 폴더", info.backupDirectory], ["포트", info.port]].map(([label, value]) => <div key={label}><dt className="text-muted">{label}</dt><dd style={{ overflowWrap: "anywhere", margin: 0 }}>{value}</dd></div>)}</dl>
        <p>번역 도구: {info.tools.whisper ? "준비됨" : "미설정"} · Gemini 키: {info.tools.gemini ? "설정됨" : "미설정"} · 다운로드 도구: {info.tools.ytDlp ? "준비됨" : "PATH 확인 필요"}</p>
        <p>최근 DB 백업: {info.backups[0] ? `${new Date(info.backups[0].createdAt).toLocaleString("ko-KR")} · ${info.backups[0].name}` : "아직 없음"} (서버 실행 중 하루 간격으로 보관)</p>
        {!!info.failures?.length && <details>
          <summary>최근 작업 오류 {info.failures.length}건</summary>
          <p className="text-muted">이번 서버 실행 중 발생한 오류를 최대 30건 표시합니다.</p>
          <ol>{info.failures.map(job => <li key={job.id}>
            <time>{new Date(job.time).toLocaleString("ko-KR")}</time> · {job.label} · {job.error}
          </li>)}</ol>
        </details>}
        {info.work.length > 0 && <ul>{info.work.slice(0, 8).map(job => <li key={job.id}>{job.label} · {labels[job.state] || job.state}{job.error && ` · ${job.error}`}</li>)}</ul>}
      </> : !error && <p role="status">서버 상태를 확인하고 있습니다.</p>}
    </div>
  </section>;
}
