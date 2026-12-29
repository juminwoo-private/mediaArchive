"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { suggestedAliases, collectionFormats, exclusionLabels, musicShows, showGroups, showIds, searchChanged as changedSearch, intervals, koreanDay, type Candidate, type CollectionFormat, type CollectionConfig, type CollectionPreview, type PreviewOutcome, type CollectionStatus, type ExclusionReason, type RunReport } from "@/lib/person-collection-shared";
import styles from "./PersonCollection.module.css";

const time = (value: string) => new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" });
type Result = CollectionStatus & { notice: string; undoToken: string };

async function request<T = Result>(personId: string, action: string, params = {}): Promise<T> {
  const res = await fetch("/api/manage/person-collection", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personId, action, ...params }),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result) throw new Error(result?.error || "수집 정보를 가져오지 못했습니다.");
  return result;
}

function ReviewVideo({ video }: { video: Candidate }) {
  return (
    <a className={styles.videoLink} href={"https://www.youtube.com/watch?v=" + video.id} target="_blank" rel="noreferrer">
      <Image unoptimized loading="lazy" src={`https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`}
        width={112} height={63} alt="" />
      <span>{video.title} ↗</span>
    </a>
  );
}

const previewLabels: Record<PreviewOutcome, string> = { register: "등록", review: "검토", exclude: "제외" };

function PreviewResults({ result, live }: { result: CollectionPreview; live: boolean }) {
  if (!result.scanned) return <p role="status">{live ? "YouTube 첫 페이지에서 찾은 영상이 없습니다." : "미리 테스트할 이전 수집 후보가 없습니다."}</p>;
  return <div className={styles.previewResults}>
    <p role="status">
      {live ? "YouTube 첫 페이지" : "이전 수집"} 후보 {result.scanned}개 · 예상 등록 {result.counts.register}개 · 검토 {result.counts.review}개 · 제외 {result.counts.exclude}개
    </p>
    <p>오늘 이미 등록한 {result.addedToday}개를 일일 한도에 반영했습니다.</p>
    <details open>
      <summary>판정 사유 및 후보 예시</summary>
      {(Object.keys(previewLabels) as PreviewOutcome[]).map(outcome => result.counts[outcome] > 0 && (
        <section key={outcome} className={styles.previewGroup}>
          <h3>{previewLabels[outcome]} {result.counts[outcome]}개</h3>
          <p>{Object.entries(result.reasons[outcome]).map(([reason, count]) => reason + " " + count + "개").join(" · ")}</p>
          <ul>
            {result.sample.filter(entry => entry.outcome === outcome).map(({ video, reason }) => (
              <li key={video.id} className={styles.candidate}>
                <ReviewVideo video={video} />
                <p>{[video.channel, reason].filter(Boolean).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </details>
  </div>;
}

type ExcludedPage = { videos: (Candidate & { recoverable: boolean })[]; more: boolean };

function CollectionReports({ personId, reports, historyPage, historyCount, navigate, busy, recover }: {
  personId: string; reports: RunReport[]; busy: boolean; historyPage: number; historyCount: number;
  navigate: (page: number) => void;
  recover: (reportId: string, reason: ExclusionReason, videoId: string) => Promise<boolean>;
}) {
  const [reportId, setReportId] = useState("");
  const [reason, setReason] = useState<ExclusionReason | "">("");
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; result?: ExcludedPage; error?: string }>();
  const report = reports.find(item => item.id === reportId) ?? reports[0];
  const id = report?.id;
  const key = `${id}/${reason}/${page}/${refresh}`;
  const data = loaded?.key === key ? loaded : undefined;
  const total = Object.values(report?.exclusions ?? {}).reduce((sum, count) => sum + count, 0);

  useEffect(() => {
    if (!id || !reason) return;
    let active = true;
    request<ExcludedPage>(personId, "excluded", { reportId: id, reason, page }).then(result => {
      if (active) setLoaded({ key, result });
    }).catch((error: Error) => {
      if (active) setLoaded({ key, error: error.message });
    });
    return () => { active = false; };
  }, [id, key, page, personId, reason, report?.updatedAt]);

  if (!report) return null;
  return (
    <details className={styles.report} onToggle={e => { if (!e.currentTarget.open) setReason(""); }}>
      <summary>자동 수집 보고서 · 제외 {total}건</summary>
      <label>수집 실행
        <select className="input-field" value={report.id} onChange={e => {
          setReportId(e.target.value); setReason(""); setPage(0);
        }}>
          {reports.map(item => <option key={item.id} value={item.id}>{time(item.startedAt)}</option>)}
        </select>
      </label>
      {historyCount > 30 && <div className={styles.paging}>
        {historyPage > 0 && <button type="button" className="btn btn-ghost btn-sm"
          onClick={() => { setReason(""); setPage(0); navigate(historyPage - 1); }}>최근 실행</button>}
        {(historyPage + 1) * 30 < historyCount && <button type="button" className="btn btn-ghost btn-sm"
          onClick={() => { setReason(""); setPage(0); navigate(historyPage + 1); }}>이전 실행</button>}
      </div>}
      <p>{({ completed: "완료", running: "다음 검색 단계 대기", retry: "재시도 대기", interrupted: "검색 조건 변경으로 종료" })[report.state]}
        {" · "}검색 결과 {report.scanned}건 · 등록 {report.added}개 · 새 검토 {report.waiting}개</p>
      {report.note && <p>{report.note}</p>}
      <div className={styles.reasonButtons}>
        {(Object.entries(report.exclusions) as [ExclusionReason, number][]).map(([value, count]) => (
          <button key={value} type="button" className="btn btn-secondary btn-sm" aria-pressed={value === reason}
            onClick={() => { setReason(value === reason ? "" : value); setPage(0); }}>{exclusionLabels[value]} {count}건</button>
        ))}
      </div>
      {reason && <>
        <h3>{exclusionLabels[reason]} 영상</h3>
        <p>사유별 건수에는 같은 영상이 여러 번 검색되거나 영상 정보가 없는 결과도 포함됩니다.</p>
        {!data && <p role="status">제외 영상을 불러오는 중…</p>}
        {data?.error && <p role="alert">{data.error}</p>}
        {data?.result?.videos.length === 0 && <p>표시할 영상 정보가 없습니다.</p>}
        {data?.result?.videos.map(video => (
          <div key={video.id} className={styles.candidate}>
            <ReviewVideo video={video} />
            <p>{[video.channel, Number.isFinite(Date.parse(video.publishedAt)) ? time(video.publishedAt) : ""].filter(Boolean).join(" · ")}</p>
            {video.recoverable && <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
              onClick={async () => { if (await recover(report.id, reason, video.id)) setRefresh(value => value + 1); }}>검토로 복원</button>}
          </div>
        ))}
        <div className={styles.paging}>
          {page > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPage(page - 1)}>이전</button>}
          {data?.result?.more && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPage(page + 1)}>다음</button>}
        </div>
      </>}
    </details>
  );
}

export default function PersonCollection({ person, close, changed }: {
  person: { id: string; name: string }; close: () => void; changed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [state, setState] = useState<Result>();
  const [reviewQuery, setReviewQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [undoToken, setUndoToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<CollectionConfig>({
    format: "all", query: person.name, since: "", enabled: true, exclude: "", interval: 6, limit: 10, reviewOnly: false,
  });

  const [preview, setPreview] = useState<{ key: string; result?: CollectionPreview; error?: string; live?: boolean }>();
  const [previewBusy, setPreviewBusy] = useState<"preview" | "previewLive" | null>(null);
  const draftKey = JSON.stringify([person.id, draft]);
  const visiblePreview = preview?.key === draftKey ? preview : undefined;

  async function previewDraft(action: "preview" | "previewLive") {
    if (previewBusy) return;
    setPreviewBusy(action);
    setPreview(undefined);
    try {
      const result = await request<CollectionPreview>(person.id, action, { config: draft });
      if (mountedRef.current) setPreview({ key: draftKey, result, live: action === "previewLive" });
    } catch (error) {
      if (mountedRef.current) setPreview({ key: draftKey, error: (error as Error).message });
    } finally {
      if (mountedRef.current) setPreviewBusy(null);
    }
  }

  const suggested = suggestedAliases(person.name);
  const saved = state?.config;
  const searchChanged = saved && changedSearch(saved, draft);
  const dirty = saved ? searchChanged || saved.interval !== draft.interval || saved.limit !== draft.limit ||
    saved.reviewOnly !== draft.reviewOnly : !!(draft.since || draft.until || draft.stage || draft.aliases !== undefined || draft.query !== person.name ||
      draft.exclude || draft.excludeChannels || draft.format !== "all" || draft.interval !== 6 || draft.limit !== 10 || draft.reviewOnly);

  const selectedIds = state?.pending.filter(video => selected.includes(video.id)).map(video => video.id) ?? [];
  const filters = {
    reviewQuery: state?.reviewQuery ?? "", reviewChannel: state?.reviewChannel ?? "",
    reviewReason: state?.reviewReason ?? "", reviewPage: state?.reviewPage ?? 0, reportPage: state?.reportPage ?? 0,
  };
  const filtered = !!(reviewQuery || filters.reviewQuery || filters.reviewChannel || filters.reviewReason);

  function tryClose() {
    if (busy || (dirty && !window.confirm("저장하지 않은 변경사항을 버리고 닫을까요?"))) return;
    dialog.current?.close();
  }

  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
    let active = true;
    request(person.id, "status").then(result => {
      if (!active) return;
      setState(result);
      if (result.config) setDraft(result.config);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [person.id]);

  // Only poll the local status route. Keep unsaved settings and review search
  // text untouched, and discard any response overtaken by a user action.
  useEffect(() => {
    if (!state?.config?.enabled || busy) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (!disposed && !document.hidden) {
        try {
          const result = await request(person.id, "status", { reviewQuery: state.reviewQuery, reviewChannel: state.reviewChannel,
            reviewReason: state.reviewReason, reviewPage: state.reviewPage, reportPage: state.reportPage });
          if (disposed) return;
          setState({ ...result, notice: state.notice });
          return;
        } catch { /* Transient failures should not interrupt editing. */ }
      }
      if (!disposed) timer = setTimeout(refresh, 5000);
    };
    const until = state.nextAt ? Date.parse(state.nextAt) - Date.now() : 60_000;
    timer = setTimeout(refresh, state.running ? 2000 : Math.min(60_000, Math.max(3000, until + 500)));
    return () => { disposed = true; clearTimeout(timer); };
  }, [person.id, busy, state]);

  async function act(action: string, params = {}) {
    setError("");
    setBusy(true);
    try {
      const result = await request(person.id, action, {
        ...filters, ...params,
      });
      if (!mountedRef.current) return false;
      setReviewQuery(result.reviewQuery ?? "");
      setState(result);
      if (action === "status" || action === "save" || action === "clearReviews") setSelected([]);
      else setSelected(current => current.filter(id => result.pending.some(video => video.id === id)));
      if (result.undoToken || action === "undoIgnore") setUndoToken(result.undoToken);
      if (result.config && (action === "save" || !dirty)) setDraft(result.config);
      else if (result.config && (action === "pause" || action === "resume")) {
        setDraft(current => ({ ...current, enabled: result.config!.enabled }));
      }
      if (action !== "status") changed();
      return true;
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
      return false;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} className={styles.dialog} onClose={close} aria-labelledby="collection-heading"
      onCancel={event => { event.preventDefault(); tryClose(); }}>
      <header>
        <h2 id="collection-heading">{person.name} · YouTube 자동 수집</h2>
        <button type="button" className="icon-btn" aria-label="닫기" title="닫기" disabled={busy} onClick={tryClose}><Icon name="x" /></button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!state ? (!error && <p>설정을 불러오는 중…</p>) : (
        <form onSubmit={event => { event.preventDefault(); void act("save", { config: { ...draft, enabled: saved?.enabled ?? true } }); }}>
          <div className={styles.scroll}>
            <fieldset disabled={busy}>
              <div className={styles.status}>
                <strong>{state.running ? "검색 중" : saved?.enabled && !state.quota.available && !saved.stage ? "한도 대기" : saved?.enabled ? "수집 중" : saved?.until && state.note.includes("지정 기간 검색 완료") ? "기간 완료" : saved ? "일시 정지" : "미설정"}</strong>
                <span>누적 등록 {state.registered}개 · 검토 {state.waiting}개</span>
                <button type="button" className="icon-btn" title="상태 새로고침" aria-label="상태 새로고침" onClick={() => act("status")}><Icon name="refresh" size={16} /></button>
              </div>
              {!state.configured && <p role="alert">서버에 YouTube API 키를 설정해 주세요.</p>}
              <div className={styles.progress} aria-live="polite">
                {state.progress.pages > 0 && <span>
                  {state.progress.more ? "진행 상황" : "최근 검색"} · {state.progress.pages}페이지 확인
                  {state.progress.scanned != null && (" · " + (state.progress.countFrom ? state.progress.countFrom + "페이지부터 " : "") + "검색 결과 " + state.progress.scanned + "건")}
                  {state.progress.added != null && " · 등록 " + state.progress.added + "개"}
                </span>}
                <span>오늘 YouTube 검색 {state.quota.used} / {state.quota.limit}회 (전체 공유)</span>
              </div>
              {state.note && <p>{state.note}</p>}
              <CollectionReports personId={person.id} reports={state.reports} busy={busy}
                historyPage={state.reportPage} historyCount={state.reportCount} navigate={reportPage => void act("status", { reportPage })}
                recover={(reportId, reason, videoId) => act("recoverExcluded", { reportId, reason, videoId })} />
              {state.lastAt && <p>최근 확인 {time(state.lastAt)}</p>}
              {state.nextAt && !state.running && <p>다음 확인 {time(state.nextAt)} (한국 시간)</p>}
              <div className={styles.fields}>
                <label>검색 시작일
                  <input className="input-field" type="date" required min="2005-01-01" max={draft.until || koreanDay()} value={draft.since}
                    onChange={e => setDraft({ ...draft, since: e.target.value })} />
                </label>
                <label>검색 종료일 (선택)
                  <input className="input-field" type="date" min={draft.since || "2005-01-01"} max={koreanDay()} value={draft.until ?? ""}
                    onChange={e => setDraft({ ...draft, until: e.target.value || undefined })} />
                </label>
              </div>
              <div className={styles.status}>
                <p>{draft.until
                  ? "시작일 00시부터 종료일 23:59(한국 시간)까지 공개된 영상을 찾은 뒤 완료되면 자동으로 중지합니다."
                  : "시작일 00시(한국 시간)부터 오늘까지 공개된 영상을 최신순으로 계속 찾습니다. 과거 영상은 여러 번에 걸쳐 확인합니다."}</p>
                {draft.until && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ ...draft, until: undefined })}>
                    종료일 지우기
                  </button>
                )}
              </div>
              <div className={styles.fields}>
                <label>확인 주기
                  <select className="input-field" value={draft.interval} onChange={e => setDraft({ ...draft, interval: Number(e.target.value) })}>
                    {intervals.map(n => <option key={n} value={n}>{n}시간마다</option>)}
                  </select>
                </label>
                <label>수집할 영상 유형
                  <select className="input-field" value={draft.format} onChange={e => setDraft({ ...draft, format: e.target.value as CollectionFormat })}>
                    {Object.entries(collectionFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </div>
              {draft.format !== "all" && <p>선택한 유형으로 확인된 영상만 검토하거나 등록합니다.</p>}
              <div className={styles.broadcast}>
                <label>
                  <input type="checkbox" checked={!!draft.stage}
                    onChange={e => setDraft({ ...draft, stage: e.target.checked ? { tracks: "", shows: showIds } : undefined })} />
                  음악방송 무대만
                </label>
                {draft.stage && <>
                  <label>곡명 (선택)
                    <input className="input-field" maxLength={240} placeholder="예) Magnetic, Tick-Tack" value={draft.stage.tracks}
                      onChange={e => setDraft({ ...draft, stage: { ...draft.stage!, tracks: e.target.value } })} />
                  </label>
                  <p>비워 두면 선택한 음악방송에서 곡명 제한 없이 무대를 찾습니다. 여러 곡은 쉼표로 구분하세요. 직캠·인터뷰·티저는 제외합니다.</p>
                  <div className={styles.status}>
                    <span>방송 선택 {draft.stage.shows.length}/{showIds.length}</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
                      const stage = draft.stage!;
                      setDraft({ ...draft, stage: { ...stage, shows: stage.shows.length === showIds.length ? [] : showIds } });
                    }}>{draft.stage.shows.length === showIds.length ? "전체 해제" : "전체 선택"}</button>
                  </div>
                  {showGroups.map(group => (
                    <div key={group.label} role="group" aria-label={group.label}>
                      <div className={styles.showHeading}>{group.label}</div>
                      <div className={styles.shows}>
                        {group.ids.map(id => (
                          <label key={id}>
                            <input type="checkbox" checked={draft.stage!.shows.includes(id)} onChange={e => {
                              const stage = draft.stage!;
                              const shows = showIds.filter(show => show === id ? e.target.checked : stage.shows.includes(show));
                              setDraft({ ...draft, stage: { ...stage, shows } });
                            }} />
                            {musicShows[id]}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                  {!draft.stage.shows.length && <p role="alert">음악방송을 하나 이상 선택해 주세요.</p>}
                </>}
              </div>
              <label>검색어
                <input className="input-field" required maxLength={100} value={draft.query} placeholder="예) 오마이걸 아린"
                  onChange={e => setDraft({ ...draft, query: e.target.value })} />
              </label>
              <label>검색 별칭 (선택)
                <input className="input-field" maxLength={200} value={draft.aliases ?? suggested} placeholder="예) ITZY, 있지"
                  onChange={e => setDraft({ ...draft, aliases: e.target.value })} />
              </label>
              <p>등록한 이름과 별칭 중 하나로 검색합니다. 별칭은 쉼표로 구분하고, 꼭 필요한 단어는 검색어에 추가하세요.</p>
              {suggested && draft.aliases !== undefined && <button type="button" className="btn btn-ghost btn-sm"
                onClick={() => setDraft({ ...draft, aliases: undefined })}>추천 별칭 사용 · {suggested}</button>}
              <p>한두 글자 이름만 일치하면 검토로 보냅니다. 공식 음악방송 무대는 짧은 이름도 허용합니다.</p>
              <label>제목에서 제외할 단어
                <input className="input-field" maxLength={200} placeholder="예) AI 커버, 리액션" value={draft.exclude}
                  onChange={e => setDraft({ ...draft, exclude: e.target.value })} />
              </label>
              <label>제외할 채널명
                <input className="input-field" maxLength={300} placeholder="채널명을 쉼표로 구분"
                  value={draft.excludeChannels ?? ""} onChange={e => setDraft({ ...draft, excludeChannels: e.target.value })} />
              </label>
              <p>영상에 표시된 채널명과 정확히 일치하면 제외합니다.</p>
              <div className={styles.fields}>
                <label>등록 방식
                  <select className="input-field" value={draft.reviewOnly ? "review" : "auto"} onChange={e => setDraft({ ...draft, reviewOnly: e.target.value === "review" })}>
                    <option value="auto">자동 등록</option><option value="review">승인 후 등록</option>
                  </select>
                </label>
                <label>하루 자동 등록 한도
                  <input type="number" className="input-field" required min={1} max={50} value={draft.limit || ""}
                    onChange={e => setDraft({ ...draft, limit: Number(e.target.value) })} />
                </label>
              </div>
              <p>일반 보관함에 YouTube 링크로 추가합니다. 한도를 넘는 영상은 검토 목록으로 보냅니다.</p>
              <section className={styles.preview}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(previewBusy)}
                  onClick={event => { if (event.currentTarget.form?.reportValidity()) void previewDraft("preview"); }}>
                  수집 조건 미리 테스트
                </button>
                <p>이전 후보와 최근 보고서 최대 10건을 현재 입력값으로 다시 판정합니다. YouTube 검색 한도를 쓰지 않습니다.</p>
                <p>영상 설명과 최신 공개 상태는 표본에 없을 수 있어 실제 수집 결과와 다를 수 있습니다.</p>
                {previewBusy && <p role="status">{previewBusy === "previewLive" ? "YouTube 첫 페이지를 조회하는 중…" : "수집 조건을 테스트하는 중…"}</p>}
                {visiblePreview?.error && <p role="alert">{visiblePreview.error}</p>}
                {visiblePreview?.result && <PreviewResults result={visiblePreview.result} live={Boolean(visiblePreview.live)} />}
                {visiblePreview?.result?.liveAvailable && <>
                  <p id="collection-live-preview-cost">
                    공유 일일 검색 횟수에서 1회를 사용합니다. YouTube 검색 1페이지(최대 50개)를 조회하며,
                    결과가 있으면 영상 상세를 한 번에 가져옵니다.
                    {draft.stage && " 방송 채널 확인이 필요하면 채널 상세를 한 번 더 조회합니다."}
                  </p>
                  <button type="button" className="btn btn-secondary btn-sm" aria-describedby="collection-live-preview-cost"
                    disabled={Boolean(previewBusy)}
                    onClick={event => { if (event.currentTarget.form?.reportValidity()) void previewDraft("previewLive"); }}>
                    YouTube 1페이지로 미리 테스트
                  </button>
                </>}
                {visiblePreview?.result?.liveAvailable === false &&
                  visiblePreview.result.scanned === 0 && !visiblePreview.live &&
                  <p>YouTube API 키가 설정되어 있고 공유 검색 횟수가 남아 있으면 첫 페이지로 테스트할 수 있습니다.</p>}
                {visiblePreview?.live && draft.format !== "all" &&
                  <p>첫 페이지의 상세 정보로 유형을 확인할 수 없는 영상은 추가 확인이 필요한 후보로 표시합니다.</p>}
              </section>
              {searchChanged && <p role="alert">검색 조건을 저장하면 미검토 후보를 초기화하고 기준일부터 다시 찾습니다. 등록한 영상과 제외 기록은 유지됩니다.</p>}
              {saved && <div className={styles.status}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={state.running || !saved.enabled || !!dirty || (!state.configured && !saved.stage) || (!state.quota.available && !saved.stage)}
                  onClick={() => act("run")}>저장된 조건으로 지금 확인</button>
                <button type="button" className="btn btn-secondary btn-sm"
                  disabled={!saved.enabled && draft.stage?.shows.length === 0}
                  onClick={event => {
                    if (saved.enabled) void act("pause");
                    else if (!dirty) void act("resume");
                    else if (event.currentTarget.form?.reportValidity()) void act("save", { config: { ...draft, enabled: true } });
                  }}>
                  {saved.enabled ? "일시 정지" : dirty ? "저장 후 수집 재개" : "수집 재개"}
                </button>
              </div>}
              {(state.cleared > 0 || state.ignored > 0) && (
                <div className={styles.recovery}>
                  {state.cleared > 0 && <button type="button" className="btn btn-secondary btn-sm"
                    onClick={() => act("restoreCleared")}>비운 목록 복원 · {state.cleared}개</button>}
                  {state.ignored > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
                    const message = person.name + "의 제외 기록 " + state.ignored + "개를 모두 해제할까요?\n\n" +
                      "이전에 전체 삭제한 영상과 개별 제외한 영상이 모두 포함됩니다. 다음 수집 때 저장된 기준일부터 다시 검색하므로 API 사용량이 발생합니다. 다시 찾은 영상은 검토 목록으로 보냅니다. 일시 정지는 유지됩니다.";
                    if (window.confirm(message)) void act("releaseExclusions", { expected: state.ignored });
                  }}>제외 해제 · {state.ignored}개</button>}
                </div>
              )}
              {undoToken && <div className={styles.recovery} role="status">
                <span>후보에서 제외했습니다.</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => act("undoIgnore", { undoToken })}>실행 취소</button>
              </div>}
              {state.waiting > 0 && (
                <div className={styles.status}>
                  <h3>등록 전 검토 · {state.waiting}개</h3>
                  <button type="button" disabled={filtered} className="btn btn-danger-ghost btn-sm" onClick={() => {
                    const message = person.name + "의 검토 대기 항목 " + state.waiting + "개를 모두 비울까요?\n\n" +
                      "화면에 보이지 않는 항목도 포함됩니다. 비운 후보는 복원할 수 있으며 다음 검색에서 다시 나타날 수 있습니다. 보관함 영상은 유지됩니다.";
                    if (window.confirm(message)) void act("clearReviews", { reviewVersion: state.reviewVersion });
                  }}><Icon name="trash" size={15} />목록 비우기</button>
                </div>
              )}
              {state.waiting > 0 && <>
                <div className={styles.reviewSearch}>
                  <input className="input-field" type="search" maxLength={100} value={reviewQuery}
                    aria-label="검토 목록 제목 또는 채널 검색" placeholder="제목·채널 검색"
                    onChange={e => setReviewQuery(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (!e.nativeEvent.isComposing) void act("status", { reviewQuery, reviewPage: 0 });
                      }
                    }} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => act("status", { reviewQuery, reviewPage: 0 })}>검색</button>
                  {filtered && <button type="button" className="icon-btn" aria-label="검토 검색과 필터 초기화" title="검토 검색과 필터 초기화"
                    onClick={() => act("status", { reviewQuery: "", reviewChannel: "", reviewReason: "", reviewPage: 0 })}><Icon name="x" size={16} /></button>}
                </div>
                <div className={styles.fields}>
                  <label>채널
                    <select className="input-field" value={state.reviewChannel}
                      onChange={e => act("status", { reviewChannel: e.target.value, reviewPage: 0 })}>
                      <option value="">모든 채널</option>
                      {state.channels.map(channel => <option key={channel}>{channel}</option>)}
                    </select>
                  </label>
                  <label>검토 사유
                    <select className="input-field" value={state.reviewReason}
                      onChange={e => act("status", { reviewReason: e.target.value, reviewPage: 0 })}>
                      <option value="">모든 사유</option>
                      {state.reasons.map(reason => <option key={reason}>{reason}</option>)}
                    </select>
                  </label>
                </div>
                <p>{state.reviewMatches ? `검색 결과 ${state.reviewMatches}개` : "일치하는 후보가 없습니다."}</p>
                {state.pending.length > 0 && <div className={styles.status}>
                  <label className={styles.selectVideo}>
                    <input type="checkbox" checked={selectedIds.length === state.pending.length}
                      onChange={e => setSelected(e.target.checked ? state.pending.map(video => video.id) : [])} />
                    이 페이지 전체 선택
                  </label>
                  {selectedIds.length > 0 && <div className={styles.reasonButtons}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => act("approve", { videoIds: selectedIds })}>{selectedIds.length}개 등록</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => act("ignore", { videoIds: selectedIds })}>{selectedIds.length}개 제외</button>
                  </div>}
                </div>}
              </>}
              {state.pending.map(video => (
                <div className={styles.candidate} key={video.id}>
                  <div className={styles.videoRow}>
                    <input type="checkbox" className={styles.checkbox} aria-label={video.title + " 선택"} checked={selectedIds.includes(video.id)}
                      onChange={e => setSelected(current => e.target.checked ? [...current, video.id] : current.filter(id => id !== video.id))} />
                    <ReviewVideo video={video} />
                  </div>
                  {video.stage && <p>{video.stage}</p>}
                  <p>{video.format === "shorts" ? "쇼츠 · " : video.format === "video" ? "일반 영상 · " : ""}{video.channel} · {time(video.publishedAt)} · {video.reason}</p>
                  <div className={styles.status}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => act("approve", { videoId: video.id })}>등록</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => act("ignore", { videoId: video.id })}>계속 제외</button>
                  </div>
                </div>
              ))}
              <div className={styles.paging}>
                {state.reviewPage > 0 && <button type="button" className="btn btn-ghost btn-sm"
                  onClick={() => act("status", { reviewPage: state.reviewPage - 1 })}>이전</button>}
                {(state.reviewPage + 1) * 30 < state.reviewMatches && <button type="button" className="btn btn-ghost btn-sm"
                  onClick={() => act("status", { reviewPage: state.reviewPage + 1 })}>다음</button>}
              </div>
            </fieldset>
          </div>
          <footer>
            <span role="status">{busy ? "처리 중…" : dirty
              ? (saved?.enabled === false ? "미저장 변경사항 · 수집 정지 중" : "저장하지 않은 변경사항")
              : state.notice || (saved ? (saved.enabled ? "저장됨 · 수집 켜짐" : "저장됨 · 수집 정지 중") : "기준일을 입력해 주세요.")}</span>
            <button type="submit" className="btn btn-primary" disabled={busy || (!!saved && !dirty) || draft.stage?.shows.length === 0}>
              {saved ? dirty ? "설정 저장" : "저장됨" : "자동 수집 시작"}
            </button>
          </footer>
        </form>
      )}
    </dialog>
  );
}
