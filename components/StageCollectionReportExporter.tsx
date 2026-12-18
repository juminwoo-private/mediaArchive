"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import { koreanDay, startOfDay } from "@/lib/person-collection-shared";
import {
  renderStageCollectionCard,
  type StageCollectionReportData,
  type StageCollectionReportTheme,
} from "@/lib/stage-collection-report";
import styles from "./StageCollectionReport.module.css";

interface ReportPerson {
  id: string;
  name: string;
}

type PeriodPreset = "all" | "3m" | "1y";

export default function StageCollectionReportExporter({
  people,
  initialPersonId,
  today,
}: {
  people: ReportPerson[];
  initialPersonId?: string;
  today: string;
}) {
  const [personId, setPersonId] = useState(() =>
    initialPersonId && people.some(p => p.id === initialPersonId) ? initialPersonId : (people[0]?.id ?? ""),
  );
  const [song, setSong] = useState("");
  const [period, setPeriod] = useState<PeriodPreset>("all");
  const [theme, setTheme] = useState<StageCollectionReportTheme>("light");
  const [usePhoto, setUsePhoto] = useState(true);
  const [songs, setSongs] = useState<string[]>([]);
  const [report, setReport] = useState<StageCollectionReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ key: string; url: string; fileName: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const dayMs = 86_400_000;
  const from = period === "3m"
    ? koreanDay(startOfDay(today) - 90 * dayMs)
    : period === "1y"
      ? koreanDay(startOfDay(today) - 365 * dayMs)
      : "";
  const to = period === "all" ? "" : today;

  useEffect(() => {
    if (!personId) return;
    const controller = new AbortController();
    const qs = new URLSearchParams({
      person: personId,
      ...(song ? { song } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });
    const fetchReport = async () => {
      setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/discover/stages/report?${qs}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null) as {
          songs?: string[];
          report?: StageCollectionReportData;
          error?: string;
        } | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !data?.report) {
          setReport(null);
          setSongs([]);
          setError(data?.error || "수집 현황을 불러오지 못했습니다.");
          return;
        }
        setSongs(Array.isArray(data.songs) ? data.songs : []);
        setReport(data.report);
      } catch {
        if (!controller.signal.aborted) {
          setReport(null);
          setSongs([]);
          setError("수집 현황을 불러오지 못했습니다.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void fetchReport();
    return () => controller.abort();
  }, [personId, song, from, to]);

  const renderKey = report ? JSON.stringify([report, theme, usePhoto]) : "";

  useEffect(() => {
    if (!report || report.summary.confirmed === 0) return;
    const controller = new AbortController();
    let createdUrl: string | null = null;
    renderStageCollectionCard(report, { theme, usePhoto, signal: controller.signal })
      .then(blob => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        const safeArtist = report.artistName.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40) || "artist";
        const fileName = `stage-collection-${safeArtist}-${today}.png`;
        setPreview({ key: renderKey, url: createdUrl, fileName });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreview(null);
      });
    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [report, renderKey, theme, usePhoto, today]);

  if (!people.length) return null;

  const currentPreview = preview?.key === renderKey ? preview : null;
  const stageHref = `/discover/stages?${new URLSearchParams({
    person: personId,
    ...(song ? { song } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  })}`;

  return (
    <section className={styles.panel} id="stage-collection-report" aria-labelledby="stage-collection-report-title">
      <div className={styles.head}>
        <div>
          <h2 id="stage-collection-report-title">무대 도감 수집 리포트 카드</h2>
          <p className={styles.desc}>가수별 확인된 방송 무대 수집률을 카드 이미지(PNG)로 저장할 수 있습니다.</p>
        </div>
        <Link href={stageHref} className="btn btn-secondary btn-sm" prefetch={false}>
          <Icon name="calendar" size={14} />
          도감에서 보기
        </Link>
      </div>

      <div className={styles.controls}>
        <label className="field">
          <span className="field-label">가수</span>
          <select
            className="input-field"
            value={personId}
            aria-label="수집 리포트 가수 선택"
            onChange={e => {
              setPersonId(e.target.value);
              setSong("");
              setSongs([]);
              setReport(null);
            }}
          >
            {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">곡 범위</span>
          <select
            className="input-field"
            value={song}
            aria-label="수집 리포트 곡 선택"
            onChange={e => setSong(e.target.value)}
          >
            <option value="">전체 곡</option>
            {songs.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <div className="field">
          <span className="field-label">기간</span>
          <div className={styles.pillGroup} role="group" aria-label="수집 리포트 기간">
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={period === "all"} onClick={() => setPeriod("all")}>전체</button>
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={period === "3m"} onClick={() => setPeriod("3m")}>최근 3개월</button>
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={period === "1y"} onClick={() => setPeriod("1y")}>최근 1년</button>
          </div>
        </div>
        <div className="field">
          <span className="field-label">카드 테마</span>
          <div className={styles.pillGroup} role="group" aria-label="수집 리포트 카드 테마">
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>밝은 카드</button>
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>어두운 카드</button>
          </div>
        </div>
      </div>

      <label className={styles.photoCheck}>
        <input type="checkbox" checked={usePhoto} onChange={e => setUsePhoto(e.target.checked)} />
        <span>가수 대표 사진 포함 (사진이 없거나 불러올 수 없으면 엠블럼으로 대체)</span>
      </label>

      {error && <p className={styles.error} role="alert">{error}</p>}

      {loading ? (
        <p role="status" className={styles.empty}>수집 현황을 불러오는 중…</p>
      ) : report && report.summary.confirmed === 0 ? (
        <div className={styles.emptyBox}>
          <p>선택한 조건에서 아직 확인된 무대가 없습니다.</p>
          <Link href={stageHref} className="btn btn-secondary btn-sm" prefetch={false}>무대 영상 도감에서 확인하기</Link>
        </div>
      ) : report ? (
        <div className={styles.previewWrap}>
          <button
            type="button"
            className={styles.previewBtn}
            disabled={!currentPreview}
            onClick={() => dialogRef.current?.showModal()}
            aria-label="수집 리포트 카드 크게 보기"
          >
            {currentPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentPreview.url} alt={`${report.artistName} 무대 수집 리포트 카드 미리보기`} width={360} height={450} />
            ) : (
              <span className={styles.rendering}>카드 이미지 만드는 중…</span>
            )}
          </button>
          <div className={styles.previewMeta}>
            <strong>
              확인된 무대 수집률 {report.summary.rate}% · 보유 {report.summary.owned} / 확인 {report.summary.confirmed}
            </strong>
            <p>미보유 {report.summary.missing}건{report.summary.queued > 0 ? ` (대기 ${report.summary.queued}건)` : ""}</p>
            <div className={styles.actions}>
              {currentPreview ? (
                <>
                  <a className="btn btn-primary" download={currentPreview.fileName} href={currentPreview.url}>
                    <Icon name="download" size={16} />
                    PNG 저장
                  </a>
                  <button type="button" className="btn btn-secondary" onClick={() => dialogRef.current?.showModal()}>
                    크게 보기
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary" disabled>이미지 생성 중…</button>
              )}
            </div>
            <p className={styles.privacyNote}>
              계정명·프로필·NAS 경로·숨김 기록은 이미지에 포함되지 않으며, 이 기기에서만 생성됩니다.
            </p>
          </div>
        </div>
      ) : null}

      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-label="수집 리포트 카드 크게 보기"
        onClick={event => {
          if (event.target === dialogRef.current) dialogRef.current?.close();
        }}
      >
        {currentPreview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={currentPreview.url} alt={`${report?.artistName ?? "아티스트"} 무대 수집 리포트 확대 이미지`} />
        )}
        <div className={styles.dialogActions}>
          {currentPreview && (
            <a className="btn btn-primary btn-sm" download={currentPreview.fileName} href={currentPreview.url}>PNG 저장</a>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => dialogRef.current?.close()}>닫기</button>
        </div>
      </dialog>
    </section>
  );
}
