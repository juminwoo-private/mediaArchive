"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useDownloads, refreshDownloads } from "@/lib/use-downloads";
import { formatFileSize } from "@/lib/format-file-size";
import { HEALTH_CATEGORIES, type HealthCategory, type HealthItem, type HealthResult, type StorageDashboard } from "@/lib/library-inspection-shared";

const API = "/api/library/inspection";
const number = (value: number) => value.toLocaleString("ko-KR");
const time = (value: string) => new Date(value).toLocaleString("ko-KR");
const CATEGORY_KEYS = Object.keys(HEALTH_CATEGORIES) as HealthCategory[];
const DISPLAY_LIMIT = 96;

type Scan = {
  scanned: number;
  total: number;
  next: string | null;
  backup: HealthResult["backup"];
  counts: Partial<Record<HealthCategory, number>>;
  items: HealthItem[];
  byCategory: Partial<Record<HealthCategory, HealthItem[]>>;
};

export default function StorageInspection() {
  const [dashboard, setDashboard] = useState<StorageDashboard | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [dashboardError, setDashboardError] = useState(false);
  const [scan, setScan] = useState<Scan | null>(null);
  const [running, setRunning] = useState(false);
  const activeScan = useRef<AbortController | null>(null);
  const [scanError, setScanError] = useState("");
  const [category, setCategory] = useState<HealthCategory | "all">("all");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(API, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        setDashboard(await response.json() as StorageDashboard);
      })
      .catch(() => { if (!controller.signal.aborted) setDashboardError(true); });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => () => activeScan.current?.abort(), []);

  async function examine(continueScan = false) {
    if (activeScan.current) return;
    const controller = new AbortController();
    activeScan.current = controller;
    setRunning(true);
    setScanError("");
    let current = continueScan ? scan : null;
    if (!continueScan) {
      setScan(null);
      setCategory("all");
    }
    try {
      do {
        const response = await fetch(API, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({ after: current?.next ?? null }),
        });
        const data = await response.json() as HealthResult & { error?: string };
        if (controller.signal.aborted) break;
        if (!response.ok) throw new Error(data.error || "보관함을 점검하지 못했습니다.");
        const counts = { ...current?.counts };
        const byCategory = { ...current?.byCategory };
        for (const item of data.items) {
          for (const { category } of item.issues) {
            counts[category] = (counts[category] ?? 0) + 1;
            byCategory[category] = [item, ...(byCategory[category] ?? [])].slice(0, DISPLAY_LIMIT);
          }
        }
        current = {
          ...data,
          scanned: data.scanned + (current?.scanned ?? 0),
          counts,
          byCategory,
          items: [...data.items, ...(current?.items ?? [])].slice(0, DISPLAY_LIMIT),
        };
        setScan(current);
        if (current.next) await new Promise(resolve => setTimeout(resolve, 150));
      } while (current.next && !controller.signal.aborted);
    } catch (error) {
      if (!controller.signal.aborted) setScanError(error instanceof Error && error.message ? error.message : "보관함을 점검하지 못했습니다.");
    } finally {
      activeScan.current = null;
      setRunning(false);
    }
  }


  const { storage } = useDownloads();
  const connection = storage ?? dashboard?.connection;
  const disk = connection?.disk;
  const usage = disk ? Math.round(100 * (disk.totalBytes - disk.freeBytes) / disk.totalBytes) : null;
  const shownItems = (category === "all" ? scan?.items : scan?.byCategory[category]) ?? [];

  return (
    <>
      <section className="card" id="storage-dashboard" aria-labelledby="storage-dashboard-title">
        <div className="card-header storage-inspection-header">
          <div>
            <h2 className="card-title" id="storage-dashboard-title"><Icon name="hardDrive" size={18} /> 저장소 현황</h2>
            <p className="card-desc">다운로드 저장소의 연결과 용량을 확인합니다.</p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
            setDashboardError(false);
            setDashboard(null);
            void refreshDownloads();
            setRefresh(value => value + 1);
          }}><Icon name="refresh" size={15} /> 새로고침</button>
        </div>
        <div className="card-body storage-inspection-body">
          {!dashboard && <p role={dashboardError ? "alert" : "status"}>
            {dashboardError ? "저장소 현황을 불러오지 못했습니다." : "저장소 현황을 불러오는 중…"}
          </p>}
          {dashboard && connection && <>
            <div className="storage-inspection-volume">
              <div>
                <strong>{connection.network ? "NAS 공유 폴더" : "로컬 저장소"}</strong>
                <code>{dashboard.folder}</code>
              </div>
              <span className="storage-inspection-state" data-warning={connection.reachable === false || connection.slow || connection.lowSpace}>
                {connection.reachable === false ? "연결 끊김" : connection.lowSpace ? "공간 부족" : connection.slow ? "응답 지연" : connection.reachable ? "연결됨" : "상태 확인 불가"}
              </span>
              {disk && usage !== null && <div className="storage-inspection-capacity">
                <meter min={0} max={100} value={usage} aria-label="디스크 사용률">{usage}%</meter>
                <span>남은 공간 {formatFileSize(disk.freeBytes)} / 전체 {formatFileSize(disk.totalBytes)} · {usage}% 사용</span>
              </div>}
              {connection.lowSpace && <p className="field-hint">남은 공간이 적어 새 다운로드가 대기할 수 있습니다.</p>}
            </div>
            <dl className="storage-inspection-stats">
              <div><dt>영상 파일</dt><dd>{number(dashboard.media.video)}개</dd><small>{formatFileSize(dashboard.media.videoBytes)}</small></div>
              <div><dt>음악 파일</dt><dd>{number(dashboard.media.audio)}개</dd><small>{formatFileSize(dashboard.media.audioBytes)}</small></div>
              <div><dt>사진 파일</dt><dd>{number(dashboard.media.image)}개</dd><small>{formatFileSize(dashboard.media.imageBytes)}</small></div>
              <div><dt>외부 링크</dt><dd>{number(dashboard.media.link)}개</dd></div>
              <div><dt>보관함 기록 용량</dt><dd>{formatFileSize(dashboard.media.recordedBytes)}</dd>
                {dashboard.media.unknownSizes > 0 && <small>크기 미기록 {number(dashboard.media.unknownSizes)}개</small>}</div>
            </dl>
            <div className="storage-inspection-line">
              <span><strong>파일 백업</strong> · {dashboard.backup.running ? "진행 중" : dashboard.backup.error ? "최근 백업 오류" :
                dashboard.backup.configured ? (dashboard.backup.lastSuccess ? "설정됨" : "첫 백업 대기") : "미설정"}
                {dashboard.backup.lastSuccess && <small>최근 완료 {time(dashboard.backup.lastSuccess)}</small>}
              </span>
              <a href="#media-file-backup" className="btn btn-ghost btn-sm">백업 관리</a>
            </div>
            <div className="storage-inspection-line">
              <span><strong>사라진 원본</strong> · {scan ? `${number(scan.counts.missing ?? 0)}개 확인${scan.next ? " (부분 점검)" : ""}` : "점검 후 표시"}
                {!!scan?.counts.unavailable && <small>접근 불가 {number(scan.counts.unavailable)}개</small>}
              </span>
              <a href="#library-health" className="btn btn-ghost btn-sm">보관함 점검</a>
            </div>
          </>}
        </div>
      </section>
      <section className="card" id="library-health" aria-labelledby="library-health-title">
        <div className="card-header storage-inspection-header">
          <div>
            <h2 className="card-title" id="library-health-title"><Icon name="checkCircle" size={18} /> 보관함 점검</h2>
            <p className="card-desc">원본, 썸네일, 분류, 백업 상태를 24개씩 나누어 확인합니다.</p>
          </div>
          <div className="btn-group">
            <button type="button" className={scan?.next ? "btn btn-ghost btn-sm" : "btn btn-primary btn-sm"} disabled={running}
              onClick={() => void examine()}>{scan ? "처음부터" : "점검 시작"}</button>
            {running ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => activeScan.current?.abort()}>점검 중지</button> :
              scan?.next && <button type="button" className="btn btn-primary btn-sm" onClick={() => void examine(true)}>점검 계속</button>}
          </div>
        </div>
        <div className="card-body storage-inspection-body">
          {running && <p role="status">원본과 기록을 확인하는 중…</p>}
          {scanError && <p role="alert">{scanError}</p>}
          {scan && <>
            <div className="storage-inspection-line" role="status">
              <span>{number(scan.scanned)} / {number(scan.total)}개 점검</span>
              <strong>{scan.next ? (running ? "점검 중" : "부분 점검") : "완료"}</strong>
            </div>
            {scan.backup === "unavailable" && <p className="field-hint">파일 백업 목록에 접근할 수 없어 사본 여부를 확인하지 못했습니다.</p>}
            <div className="storage-inspection-filters" role="group" aria-label="점검 결과 종류">
              <button type="button" className="btn btn-ghost btn-sm" aria-pressed={category === "all"} onClick={() => setCategory("all")}>전체</button>
              {CATEGORY_KEYS.map(key => <button type="button" key={key} className="btn btn-ghost btn-sm"
                aria-pressed={category === key} onClick={() => setCategory(key)}>
                {HEALTH_CATEGORIES[key]} {number(scan.counts[key] ?? 0)}
              </button>)}
            </div>
            {shownItems.length === DISPLAY_LIMIT && <p className="field-hint">최근 확인한 항목 최대 {DISPLAY_LIMIT}개를 표시합니다.</p>}
            {!shownItems.length && <p className="field-hint">표시할 항목이 없습니다.</p>}
            {shownItems.length > 0 && <ul className="storage-inspection-results">
              {shownItems.map(item => <li key={item.id}>
                <span className="storage-inspection-preview" aria-hidden="true">
                  <Icon name="image" size={20} />
                  {item.thumbnail && <Image alt="" src={item.thumbnail} fill unoptimized referrerPolicy="no-referrer"
                    onError={event => { event.currentTarget.hidden = true; }} />}
                </span>
                <div>
                  <Link href={`/play/${item.id}`}>{item.title}</Link>
                  <ul>{item.issues.filter(issue => category === "all" || issue.category === category).map(issue => (
                    <li key={issue.category}><strong>{HEALTH_CATEGORIES[issue.category]}</strong> · {issue.detail}</li>
                  ))}</ul>
                </div>
                <div className="storage-inspection-actions">
                  <Link href={`/edit/${item.id}`} className="btn btn-ghost btn-sm">편집</Link>
                  {item.issues.some(issue => issue.category === "missing") && <a href="#media-reconnect" className="btn btn-ghost btn-sm">다시 연결</a>}
                  {item.issues.some(issue => issue.category === "unbacked") && <a href="#media-file-backup" className="btn btn-ghost btn-sm">백업 관리</a>}
                </div>
              </li>)}
            </ul>}
          </>}
        </div>
      </section>
    </>
  );
}
