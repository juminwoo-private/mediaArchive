"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { refreshDownloads } from "@/lib/use-downloads";
import Icon from "@/components/Icon";
import { koreanDay, musicShows, showGroups, startOfDay, type ShowId } from "@/lib/person-collection-shared";
import type { StageAddMode } from "@/lib/stage-guide-add";
import { addMissingStagesAction, confirmStage, scanMissingStages, type AddMissingStagesResult } from "./actions";
import styles from "./StageGuide.module.css";

function buildStageHref(params: { person?: string; song?: string; from?: string; to?: string; missing?: boolean }) {
  const qs = new URLSearchParams();
  if (params.person) qs.set("person", params.person);
  if (params.person && params.song) qs.set("song", params.song);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.person && params.missing) qs.set("missing", "1");
  const q = qs.toString();
  return q ? `/discover/stages?${q}` : "/discover/stages";
}

export function StageGuidePicker({ people, person, songs, song, from, to, today, onlyMissing = false }: {
  people: { id: string; name: string }[];
  person: string;
  songs: string[];
  song: string;
  from: string;
  to: string;
  today: string;
  onlyMissing?: boolean;
}) {
  const router = useRouter();
  const [customSong, setCustomSong] = useState("");
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [customOpen, setCustomOpen] = useState(false);

  const dayMs = 86_400_000;
  const from3m = koreanDay(startOfDay(today) - 90 * dayMs);
  const from1y = koreanDay(startOfDay(today) - 365 * dayMs);
  const isAll = !from && !to;
  const is3m = from === from3m && to === today;
  const is1y = from === from1y && to === today;
  const isCustomRange = !isAll && !is3m && !is1y;

  const navigate = (next: { person?: string; song?: string; from?: string; to?: string; missing?: boolean }) => {
    router.push(buildStageHref(next));
  };

  const applyCustomSong = (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = customSong.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!person) return;
    navigate({ person, song: cleaned, from, to, missing: onlyMissing });
  };

  const applyDateRange = (event: React.FormEvent) => {
    event.preventDefault();
    let nextFrom = draftFrom.trim();
    let nextTo = draftTo.trim();
    if (nextFrom && nextTo && nextFrom > nextTo) {
      [nextFrom, nextTo] = [nextTo, nextFrom];
    }
    navigate({ person, song, from: nextFrom, to: nextTo, missing: onlyMissing });
  };

  return <div className={styles.controls}>
    <div className={styles.picker}>
      <label className="field" htmlFor="stage-person">
        <span className="field-label">가수</span>
        <select id="stage-person" className="input-field" value={person} onChange={event => {
          const id = event.target.value;
          navigate({ person: id, from, to });
        }}>
          <option value="">가수 선택</option>
          {people.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      <label className="field" htmlFor="stage-song">
        <span className="field-label">보관함 곡</span>
        <select id="stage-song" className="input-field" value={song} disabled={!person} onChange={event => {
          navigate({ person, song: event.target.value, from, to, missing: onlyMissing });
        }}>
          <option value="">전체 곡</option>
          {songs.map(title => <option key={title} value={title}>{title}</option>)}
        </select>
      </label>
      <form className={styles.customSong} onSubmit={applyCustomSong}>
        <label className="field" htmlFor="stage-custom-song">
          <span className="field-label">곡 직접 입력</span>
          <div className={styles.inlineInput}>
            <input
              id="stage-custom-song"
              type="text"
              className="input-field"
              value={customSong}
              onChange={event => setCustomSong(event.target.value)}
              placeholder="곡명 입력 (선택)"
              maxLength={80}
              disabled={!person}
            />
            <button type="submit" className="btn btn-secondary btn-sm" disabled={!person || (!song && !customSong.trim())}>{customSong.trim() || !song ? "적용" : "전체 곡"}</button>
          </div>
        </label>
      </form>
    </div>

    <div className={styles.periodRow}>
      <div className={styles.presetGroup} role="group" aria-label="조회 기간">
        <span className={styles.periodLabel}>기간</span>
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={!customOpen && isAll} onClick={() => { setCustomOpen(false); navigate({ person, song, missing: onlyMissing }); }}>전체</button>
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={!customOpen && is3m} onClick={() => { setCustomOpen(false); navigate({ person, song, from: from3m, to: today, missing: onlyMissing }); }}>최근 3개월</button>
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={!customOpen && is1y} onClick={() => { setCustomOpen(false); navigate({ person, song, from: from1y, to: today, missing: onlyMissing }); }}>최근 1년</button>
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={customOpen || isCustomRange} onClick={() => setCustomOpen(v => !v)}>직접 지정</button>
      </div>
      {(customOpen || isCustomRange) && (
        <form className={styles.dateRange} onSubmit={applyDateRange}>
          <input type="date" className="input-field" aria-label="시작일" value={draftFrom} min="2005-01-01" max={today} onChange={e => setDraftFrom(e.target.value)} />
          <span aria-hidden="true">~</span>
          <input type="date" className="input-field" aria-label="종료일" value={draftTo} min="2005-01-01" max={today} onChange={e => setDraftTo(e.target.value)} />
          <button type="submit" className="btn btn-secondary btn-sm">기간 적용</button>
        </form>
      )}
    </div>
  </div>;
}

export function ConfirmStageForm({ person, song, today }: { person: string; song: string; today: string }) {
  const [state, submit, pending] = useActionState(confirmStage, { error: "" });
  return <details className={styles.confirmation}>
    <summary>관리자 · 방송 확인</summary>
    <p className="field-hint">방송사 자료에서 가수, 곡, 실제 방송일을 확인한 뒤 저장하세요.</p>
    <form action={submit} className={styles.confirmForm}>
      <input type="hidden" name="person" value={person} />
      <label className="field"><span className="field-label">곡</span><input className="input-field" name="song" defaultValue={song} maxLength={80} required /></label>
      <label className="field"><span className="field-label">방송</span>
        <select className="input-field" name="show" required defaultValue="">
          <option value="" disabled>방송 선택</option>
          {showGroups.map(group => <optgroup key={group.label} label={group.label}>
            {group.ids.map(id => <option key={id} value={id}>{musicShows[id]}</option>)}
          </optgroup>)}
        </select>
      </label>
      <label className="field"><span className="field-label">방송일</span><input className="input-field" name="date" type="date" min="2000-01-01" max={today} required /></label>
      <label className="field"><span className="field-label">공식 근거 주소</span><input className="input-field" name="source" type="url" maxLength={800} required /></label>
      <label className="field"><span className="field-label">보관함 재생 주소 (선택)</span><input className="input-field" name="archive" maxLength={800} placeholder="/play/…" /></label>
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "저장 중" : "방송 확인 저장"}</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  </details>;
}

export function ScanStagesButton({ person, song, from, to }: { person: string; song: string; from?: string; to?: string }) {
  const router = useRouter();
  const [state, submit, pending] = useActionState(scanMissingStages, { error: "", message: "" });
  useEffect(() => {
    if (state.message) router.refresh();
  }, [state.message, router]);

  const periodText = from || to
    ? `${from ? from.replaceAll("-", ".") : "처음"} ~ ${to ? to.replaceAll("-", ".") : "오늘"}`
    : "전체 기간";

  return <form action={submit} className={styles.scanBar}>
    <input type="hidden" name="person" value={person} />
    <input type="hidden" name="song" value={song} />
    <input type="hidden" name="from" value={from ?? ""} />
    <input type="hidden" name="to" value={to ?? ""} />
    <button type="submit" className="btn btn-secondary btn-sm" disabled={pending}>
      {pending ? "공식 방송 채널 확인 중…" : song ? "방송사 채널에서 미보유 무대 찾기" : "방송사 채널에서 가수 전체 무대 찾기"}
    </button>
    <span className={styles.scanScope}>대상: {periodText}</span>
    {state.message && <p className={styles.scanStatus} role="status">{state.message}</p>}
    {state.error && <p className={styles.scanError} role="alert">{state.error}</p>}
  </form>;
}

export type MissingStageAddItem = {
  url: string;
  show: ShowId;
  date: string;
  song: string;
};

export function AddMissingStageButtons({ personId, item }: { personId: string; item: MissingStageAddItem }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  const handleAdd = (mode: StageAddMode) => {
    if (pending) return;
    setError("");
    setFeedback("");
    const data = new FormData();
    data.set("personId", personId);
    data.set("mode", mode);
    data.set("items", JSON.stringify([item]));
    startTransition(async () => {
      try {
        const res = await addMissingStagesAction(data);
        if (res.error) {
          setError(res.error);
          return;
        }
        if (res.queued > 0) {
          setFeedback("대기열 추가됨");
          void refreshDownloads();
        } else if (res.added > 0) setFeedback("추가됨");
        else if (res.skipped > 0) setFeedback("이미 있음");
        router.refresh();
      } catch {
        setError("추가 요청 중 오류가 발생했습니다.");
      }
    });
  };

  if (feedback) {
    return <span className={styles.cellFeedback} role="status">{feedback}</span>;
  }

  return <>
    <div className={styles.cellActions}>
      <button
        type="button"
        className={styles.cellBtn}
        disabled={pending}
        title="다운로드 대기열에 추가"
        aria-label={`${musicShows[item.show]} ${item.date} 무대 다운로드 대기열에 추가`}
        onClick={() => handleAdd("download")}
      >
        <Icon name="download" size={12} />{pending ? "추가 중…" : "다운로드"}
      </button>
      <button
        type="button"
        className={styles.cellBtn}
        disabled={pending}
        title="링크로 즉시 등록"
        aria-label={`${musicShows[item.show]} ${item.date} 무대 링크로 보관함에 추가`}
        onClick={() => handleAdd("link")}
      >
        <Icon name="link" size={12} />{pending ? "추가 중…" : "링크"}
      </button>
    </div>
    {error && <span className={styles.cellError} role="alert">{error}</span>}
  </>;
}

export function BulkAddMissingStages({ personId, items, maxBatch = 20 }: { personId: string; items: MissingStageAddItem[]; maxBatch?: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [activeMode, setActiveMode] = useState<StageAddMode | null>(null);
  const [result, setResult] = useState<AddMissingStagesResult | null>(null);
  const [error, setError] = useState("");

  if (items.length === 0) return null;

  const batchCount = Math.min(items.length, maxBatch);
  const downloadLabel = items.length > maxBatch
    ? `미보유 ${batchCount}개 다운로드 (전체 ${items.length}개 중)`
    : `미보유 ${batchCount}개 다운로드`;
  const linkLabel = items.length > maxBatch
    ? `미보유 ${batchCount}개 링크 등록`
    : `미보유 ${batchCount}개 링크 등록`;

  const handleBulk = (mode: StageAddMode) => {
    if (pending) return;
    setError("");
    setResult(null);
    setActiveMode(mode);
    const data = new FormData();
    data.set("personId", personId);
    data.set("mode", mode);
    data.set("items", JSON.stringify(items));
    startTransition(async () => {
      try {
        const res = await addMissingStagesAction(data);
        if (res.error) {
          setError(res.error);
          return;
        }
        setResult(res);
        if (res.queued > 0) void refreshDownloads();
        router.refresh();
      } catch {
        setError("일괄 추가 요청 중 오류가 발생했습니다.");
      } finally {
        setActiveMode(null);
      }
    });
  };

  return <div className={styles.bulkWrap}>
    <div className={styles.bulkActions}>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={pending}
        onClick={() => handleBulk("download")}
      >
        <Icon name="download" size={14} />{pending && activeMode === "download" ? "대기열 등록 중…" : downloadLabel}
      </button>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={pending}
        onClick={() => handleBulk("link")}
      >
        <Icon name="link" size={14} />{pending && activeMode === "link" ? "링크 등록 중…" : linkLabel}
      </button>
    </div>
    {result?.message && (
      <p className={styles.bulkStatus} role="status">
        {result.message}
        {result.mode === "download" && result.queued > 0 && (
          <>{" "}<Link href="/downloads" className={styles.evidence}>대기열 보기</Link></>
        )}
      </p>
    )}
    {error && <p className={styles.scanError} role="alert">{error}</p>}
  </div>;
}
