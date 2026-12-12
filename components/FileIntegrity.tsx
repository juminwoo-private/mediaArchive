"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { IntegrityResult } from "@/lib/file-integrity";

const API = "/api/library/integrity";
const labels = {
  missing: "원본 없음",
  unreadable: "읽기 불가",
  changed: "내용 변경",
  duplicate: "내용 중복",
} as const;

function cancel(id: string) {
  return fetch(`${API}?id=${id}`, { method: "DELETE", keepalive: true });
}

export default function FileIntegrity() {
  const active = useRef<{ id: string; controller: AbortController } | null>(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [result, setResult] = useState<IntegrityResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => () => {
    const scan = active.current;
    if (!scan) return;
    scan.controller.abort();
    void cancel(scan.id).catch(() => {});
  }, []);

  async function start() {
    if (active.current) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    const controller = new AbortController();
    active.current = { id, controller };
    setRunning(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch(API, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }), signal: controller.signal,
      });
      const data = await response.json().catch(() => null) as (IntegrityResult & { error?: string }) | null;
      if (!response.ok || !data) throw new Error(data?.error || "파일을 검사하지 못했습니다.");
      setResult(data);
    } catch (failure) {
      if (!controller.signal.aborted) setError((failure as Error).message || "파일을 검사하지 못했습니다.");
    } finally {
      active.current = null;
      if (!controller.signal.aborted) {
        setRunning(false);
        setStopping(false);
      }
    }
  }

  async function stop() {
    if (!active.current || stopping) return;
    const scan = active.current;
    setStopping(true);
    try {
      if (!(await cancel(scan.id)).ok) throw new Error();
      // Close the client request as well to cover a stop before POST reached the server.
      if (active.current === scan) {
        scan.controller.abort();
        setStopping(false);
        setRunning(false);
        setError("검사를 중지했습니다.");
      }
    } catch {
      setError("검사를 중지하지 못했습니다. 다시 시도해 주세요.");
      setStopping(false);
    }
  }

  return (
    <section id="file-integrity" className="card" aria-labelledby="file-integrity-title">
      <div className="card-header storage-inspection-header">
        <div>
          <h2 id="file-integrity-title" className="card-title">파일 무결성 검사</h2>
          <p className="card-desc">원본을 읽어 SHA-256 값으로 내용 변경과 중복을 찾습니다. 처음 읽은 값은 비교 기준으로 저장됩니다.</p>
        </div>
        {running ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={stop} disabled={stopping}>{stopping ? "중지하는 중…" : "검사 중지"}</button>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" onClick={start}>파일 검사 시작</button>
        )}
      </div>
      {(running || error || result) && <div className="card-body">
        {running && <p role="status">파일을 읽고 있습니다. 원본 크기와 저장소 속도에 따라 시간이 걸릴 수 있습니다.</p>}
        {error && <p role="status">{error}</p>}
        {result && (
          <>
            <p role="status">{result.canceled ? "검사 중지" : "검사 완료"} · {result.scanned}개 확인 · 비교 기준 {result.baselines}개 생성</p>
            <ul>
              {Object.entries(labels).map(([key, label]) => <li key={key}>{label} {result.counts[key as keyof typeof labels]}개</li>)}
            </ul>
            {result.findings.length > 0 && (
              <ul>
                {result.findings.map(item => (
                  <li key={item.id}><Link href={`/play/${encodeURIComponent(item.id)}`}>{item.title}</Link> · {item.problems.map(key => labels[key]).join(", ")}</li>
                ))}
              </ul>
            )}
            {result.findings.length >= 100 && <p>문제가 있는 항목은 최대 100개까지 표시합니다.</p>}
          </>
        )}
      </div>}
    </section>
  );
}
