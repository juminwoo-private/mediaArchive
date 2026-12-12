"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { collectionFormats, musicShows, showIds, searchChanged as changedSearch, intervals, koreanDay, type CollectionFormat, type CollectionConfig, type CollectionStatus } from "@/lib/person-collection-shared";
import styles from "./PersonCollection.module.css";

const time = (value: string) => new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" });
type Result = CollectionStatus & { notice: string };

async function request(personId: string, action: string, params = {}): Promise<Result> {
  const res = await fetch("/api/manage/person-collection", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ personId, action, ...params }),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result) throw new Error(result?.error || "수집 정보를 가져오지 못했습니다.");
  return result;
}

export default function PersonCollection({ person, close, changed }: {
  person: { id: string; name: string }; close: () => void; changed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<Result>();
  const [reviewQuery, setReviewQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<CollectionConfig>({
    format: "all", query: person.name, since: "", enabled: true, exclude: "", interval: 6, limit: 10, reviewOnly: false,
  });

  const saved = state?.config;
  const searchChanged = saved && changedSearch(saved, draft);
  const dirty = saved ? searchChanged || saved.interval !== draft.interval || saved.limit !== draft.limit ||
    saved.reviewOnly !== draft.reviewOnly : !!(draft.since || draft.stage || draft.query !== person.name ||
      draft.exclude || draft.format !== "all" || draft.interval !== 6 || draft.limit !== 10 || draft.reviewOnly);

  function tryClose() {
    if (busy || (dirty && !window.confirm("저장하지 않은 변경사항을 버리고 닫을까요?"))) return;
    dialog.current?.close();
  }

  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    request(person.id, "status").then(result => {
      if (!active) return;
      setState(result);
      if (result.config) setDraft(result.config);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [person.id]);

  async function act(action: string, params = {}) {
    setError("");
    setBusy(true);
    try {
      const result = await request(person.id, action, {
        reviewQuery: action === "approve" || action === "ignore" ? state?.reviewQuery : "", ...params,
      });
      setReviewQuery(result.reviewQuery ?? "");
      setState(result);
      if (result.config && (action === "save" || !dirty)) setDraft(result.config);
      else if (result.config && (action === "pause" || action === "resume")) {
        setDraft(current => ({ ...current, enabled: result.config!.enabled }));
      }
      if (action !== "status") changed();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }
  return (
    <dialog ref={dialog} className={styles.dialog} onClose={close} aria-labelledby="collection-heading"
      onCancel={event => { event.preventDefault(); tryClose(); }}>
      <header>
        <h2 id="collection-heading">{person.name} · YouTube 자동 수집</h2>
        <button type="button" className="icon-btn" aria-label="닫기" disabled={busy} onClick={tryClose}><Icon name="x" /></button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!state ? (!error && <p>설정을 불러오는 중…</p>) : (
        <form onSubmit={event => { event.preventDefault(); void act("save", { config: { ...draft, enabled: saved?.enabled ?? true } }); }}>
          <div className={styles.scroll}>
            <fieldset disabled={busy}>
              <div className={styles.status}>
                <strong>{state.running ? "검색 중" : saved?.enabled ? "수집 중" : saved ? "일시 정지" : "미설정"}</strong>
                <span>누적 등록 {state.registered}개 · 검토 {state.waiting}개</span>
                <button type="button" className="icon-btn" title="상태 새로고침" aria-label="상태 새로고침" onClick={() => act("status")}><Icon name="refresh" size={16} /></button>
              </div>
              {!state.configured && <p role="alert">서버에 YouTube API 키를 설정해 주세요.</p>}
              {state.note && <p>{state.note}</p>}
              {state.lastAt && <p>최근 확인 {time(state.lastAt)}</p>}
              {state.nextAt && !state.running && <p>다음 확인 {time(state.nextAt)} (한국 시간)</p>}
              <div className={styles.fields}>
                <label>기준일
                  <input className="input-field" type="date" required min="2005-01-01" max={koreanDay()} value={draft.since}
                    onChange={e => setDraft({ ...draft, since: e.target.value })} />
                </label>
                <label>확인 주기
                  <select className="input-field" value={draft.interval} onChange={e => setDraft({ ...draft, interval: Number(e.target.value) })}>
                    {intervals.map(n => <option key={n} value={n}>{n}시간마다</option>)}
                  </select>
                </label>
              </div>
              <p>기준일 00시(한국 시간)부터 공개된 영상을 최신순으로 찾습니다. 과거 영상은 여러 번에 걸쳐 확인합니다.</p>
              <label>수집할 영상 유형
                <select className="input-field" value={draft.format} onChange={e => setDraft({ ...draft, format: e.target.value as CollectionFormat })}>
                  {Object.entries(collectionFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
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
                  <div className={styles.shows} role="group" aria-label="수집할 음악방송">
                    {showIds.map(id => (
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
                  {!draft.stage.shows.length && <p role="alert">음악방송을 하나 이상 선택해 주세요.</p>}
                </>}
              </div>
              <label>검색어
                <input className="input-field" required maxLength={100} value={draft.query} placeholder="예) 오마이걸 아린"
                  onChange={e => setDraft({ ...draft, query: e.target.value })} />
              </label>
              <p>제목에서 인물명과 검색어를 모두 확인하면 자동 등록합니다. 한두 글자 이름은 그룹명 등을 함께 입력하세요. 모호한 결과는 검토 목록에 남습니다.</p>
              <label>제목에서 제외할 단어
                <input className="input-field" maxLength={200} placeholder="예) AI 커버, 리액션" value={draft.exclude}
                  onChange={e => setDraft({ ...draft, exclude: e.target.value })} />
              </label>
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
              {searchChanged && <p role="alert">검색 조건을 저장하면 미검토 후보를 초기화하고 기준일부터 다시 찾습니다. 등록한 영상과 제외 기록은 유지됩니다.</p>}
              {saved && <div className={styles.status}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={state.running || !saved.enabled || !!dirty || !state.configured}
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
              {state.waiting > 0 && (
                <div className={styles.status}>
                  <h3>등록 전 검토 · {state.waiting}개</h3>
                  <button type="button" disabled={!!reviewQuery || !!state.reviewQuery} className="btn btn-danger-ghost btn-sm" onClick={() => {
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
                        if (!e.nativeEvent.isComposing) void act("status", { reviewQuery });
                      }
                    }} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => act("status", { reviewQuery })}>검색</button>
                  {!!state.reviewQuery && <button type="button" className="icon-btn" aria-label="검토 검색 초기화"
                    onClick={() => act("status")}><Icon name="x" size={16} /></button>}
                </div>
                <p>{!state.pending.length ? "일치하는 후보가 없습니다." : "전체 검토 목록에서 검색합니다. 한 번에 최대 30개를 표시합니다."}</p>
              </>}
              {state.pending.map(video => (
                <div className={styles.candidate} key={video.id}>
                  <a href={"https://www.youtube.com/watch?v=" + video.id} target="_blank" rel="noreferrer">{video.title} ↗</a>
                  {video.stage && <p>{video.stage}</p>}
                  <p>{video.format === "shorts" ? "쇼츠 · " : video.format === "video" ? "일반 영상 · " : ""}{video.channel} · {time(video.publishedAt)} · {video.reason}</p>
                  <div className={styles.status}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => act("approve", { videoId: video.id })}>등록</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => act("ignore", { videoId: video.id })}>계속 제외</button>
                  </div>
                </div>
              ))}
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
