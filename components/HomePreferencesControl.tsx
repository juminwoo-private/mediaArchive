"use client";

import { useRef, useState } from "react";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import {
  DEFAULT_HOME_PREFERENCES, HOME_RAIL_COUNTS, HOME_RAIL_SIZES, HOME_SECTIONS, normalizeHomePreferences,
  type HomePreferences, type HomeRailSize, type HomeSection,
} from "@/lib/home-preferences";
import styles from "./HomeArchive.module.css";

const sectionHelp: Record<HomeSection, string> = {
  hero: "시간대와 시청 기록을 참고해 한 편을 추천합니다. 다시 볼 장면이나 즐겨찾기가 있으면 앙코르도 함께 보여 줍니다.",
  continue: "멈춘 지점부터 이어 봅니다. 이어볼 영상이 없으면 최근에 다 본 영상을 보여 줍니다.",
  latest: "보관함에 최근 추가한 영상을 한 줄에 최대 8개까지 보여 줍니다.",
  memories: "지난 날짜의 기록을 바탕으로 추억의 영상을 다시 만나 봅니다.",
  curation: "무작위 영상 뽑기, 무대 착장 룩북, 밸런스 게임 등을 모아 봅니다.",
  people: "인물을 선택해 그 사람이 등장하는 영상을 찾습니다.",
  stages: "같은 곡의 여러 무대를 한곳에서 비교해 봅니다.",
  following: "팔로우한 가수의 새 무대를 확인합니다.",
  mood: "원하는 색상을 골라 비슷한 색감의 영상을 찾습니다.",
  topics: "태그를 선택해 같은 주제의 영상을 찾습니다.",
  person: "아래에서 고정한 가수 또는 자동 추천된 가수의 영상을 한 줄로 보여 줍니다.",
  favorites: "내가 하트를 누른 영상을 모아 봅니다.",
  popular: "보관함에서 조회 수가 높은 영상을 먼저 보여 줍니다.",
  unwatched: "내 시청 기록에 없는 영상 중에서 매일 골라 보여 줍니다.",
};

interface HomePreferencesControlProps {
  preferences: HomePreferences;
  artists: { id: string; name: string }[];
  onSave: (preferences: HomePreferences) => void;
}

export default function HomePreferencesControl({ preferences, artists, onSave }: HomePreferencesControlProps) {
  const [draft, setDraft] = useState(preferences);
  const [saveFailed, setSaveFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragged, setDragged] = useState<HomeSection | null>(null);
  const [dropTarget, setDropTarget] = useState<HomeSection | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const [tip, setTip] = useState<{ label: string; text: string; pinned: boolean; top?: number; bottom?: number } | null>(null);

  function helpButton(label: string, text: string) {
    const active = tip?.label === label;
    function show(button: HTMLButtonElement, pinned = false) {
      const rect = button.getBoundingClientRect();
      const position = rect.top > window.innerHeight / 2
        ? { bottom: window.innerHeight - rect.top + 4 }
        : { top: rect.bottom + 4 };
      setTip({ label, text, pinned, ...position });
    }
    return (
      <button type="button" className={styles.help} aria-label={label + " 도움말"}
        aria-describedby={active ? "home-setting-tip" : undefined}
        onPointerEnter={e => { if (e.pointerType === "mouse") show(e.currentTarget); }}
        onPointerLeave={e => { if (e.pointerType === "mouse" && active && !e.currentTarget.matches(":focus")) setTip(null); }}
        onFocus={e => { if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget); }}
        onBlur={() => { if (active) setTip(null); }}
        onClick={e => {
          if (active && tip.pinned) setTip(null);
          else show(e.currentTarget, true);
        }}>
        <Icon name="info" size={16} />
      </button>
    );
  }
  const move = (id: HomeSection, destination: number) => {
    setDraft(current => {
      const order = current.order.filter(section => section !== id);
      order.splice(destination, 0, id);
      return { ...current, order };
    });
  };
  const toggle = (id: HomeSection) => {
    setDraft(current => ({
      ...current,
      hidden: current.hidden.includes(id) ? current.hidden.filter(section => section !== id) : [...current.hidden, id],
    }));
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSaveFailed(false);
    setBusy(true);
    try {
      const response = await fetch("/api/discover/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!response.ok) throw new Error("홈 화면 설정을 저장하지 못했습니다.");
      const data = await response.json();
      const saved = normalizeHomePreferences(data.preferences);
      setDraft(saved);
      onSave(saved);
      dialog.current?.close();
      toast("홈 화면 설정을 저장했습니다.", "success");
    } catch {
      setSaveFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.settings} aria-label="홈 화면 설정" title="홈 화면 설정" aria-haspopup="dialog"
        onClick={() => {
          setSaveFailed(false);
          setDraft(preferences);
          setDragged(null);
          setDropTarget(null);
          dialog.current?.showModal();
        }}>
        <Icon name="settings" size={18} /><span>홈 화면 설정</span>
      </button>
      <dialog ref={dialog} className={styles.settingsDialog} aria-labelledby="home-settings-title"
        onClose={() => setTip(null)}
        onClick={event => { if (event.target === event.currentTarget && !busy) dialog.current?.close(); }}
        onPointerDown={e => { if (!(e.target as Element).closest("button[aria-describedby]")) setTip(null); }}
        onCancel={event => {
          if (busy || tip) event.preventDefault();
          setTip(null);
        }}>
        {tip && <div id="home-setting-tip" role="tooltip" className={styles.tip} style={{ top: tip.top, bottom: tip.bottom }}>
          <strong>{tip.label}</strong>{tip.text}
        </div>}
        <div className={styles.settingsHeader}>
          <h2 id="home-settings-title">홈 화면 설정</h2>
          <button className="icon-btn" type="button" aria-label="홈 화면 설정 닫기" title="홈 화면 설정 닫기" disabled={busy}
            onClick={() => dialog.current?.close()}><Icon name="x" size={19} /></button>
        </div>
        <form className={styles.settingsPanel} onSubmit={save}>
          <div className={styles.settingsScroll} onScroll={() => setTip(null)}>
            <fieldset disabled={busy}>
              <legend>섹션 표시 순서</legend>
              <p className={styles.hint}>체크한 섹션만 홈에 표시합니다. 화살표나 드래그로 순서를 바꿀 수 있어요.</p>
              <div className={styles.presets}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDraft({
                  ...draft, order: DEFAULT_HOME_PREFERENCES.order, hidden: DEFAULT_HOME_PREFERENCES.hidden,
                })}>핵심 5개만</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ ...draft, hidden: [] })}>모두 표시</button>
              </div>
              <ol className={styles.settingsOrder}>
                {draft.order.map((id, index) => {
                  const label = HOME_SECTIONS.find(section => section[0] === id)?.[1] ?? id;
                  return (
                    <li key={id} data-drop-target={dropTarget === id ? "" : undefined}
                      onDragOver={event => {
                        if (!dragged || dragged === id) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        setDropTarget(id);
                      }}
                      onDrop={event => {
                        event.preventDefault();
                        if (dragged && dragged !== id) move(dragged, index);
                        setDragged(null);
                        setDropTarget(null);
                      }}
                    >
                      <span draggable={!busy} className={styles.handle} aria-hidden="true"
                        onDragStart={event => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", id);
                          setDragged(id);
                        }}
                        onDragEnd={() => { setDragged(null); setDropTarget(null); }}
                      ><Icon name="menu" size={16} /></span>
                      <label><input type="checkbox" checked={!draft.hidden.includes(id)} onChange={() => toggle(id)} />{label}</label>
                      {helpButton(label, sectionHelp[id])}
                      <div>
                        <button type="button" className="icon-btn icon-btn-sm" disabled={index === 0} aria-label={`${label} 위로 이동`} title="위로" onClick={() => move(id, index - 1)}><Icon name="chevronUp" size={16} /></button>
                        <button type="button" className="icon-btn icon-btn-sm" disabled={index === draft.order.length - 1} aria-label={`${label} 아래로 이동`} title="아래로" onClick={() => move(id, index + 1)}><Icon name="chevronDown" size={16} /></button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <div className={styles.settingsFields}>
                <div>
                  <div className={styles.fieldTitle}>
                    <label htmlFor="home-artist">고정할 가수</label>
                    {helpButton("고정할 가수", "가수별 모아보기에 표시할 가수를 선택합니다. 자동 추천은 시청 기록과 즐겨찾기를 참고합니다.")}
                  </div>
                  <select id="home-artist" className="input-field" value={draft.artistId} onChange={event => setDraft({ ...draft, artistId: event.target.value })}>
                    <option value="">자동 추천</option>
                    {artists.map(artist => <option value={artist.id} key={artist.id}>{artist.name}</option>)}
                  </select>
                </div>
                <div>
                  <div className={styles.fieldTitle}>
                    <label htmlFor="home-size">가로 줄 카드 크기</label>
                    {helpButton("가로 줄 카드 크기", "가로로 넘기는 영상 카드의 크기입니다. 작게 설정하면 한 화면에 더 많이 보입니다.")}
                  </div>
                  <select id="home-size" className="input-field" value={draft.size} onChange={event => setDraft({ ...draft, size: event.target.value as HomeRailSize })}>
                    {HOME_RAIL_SIZES.map(size => <option value={size.value} key={size.value}>{size.label}</option>)}
                  </select>
                </div>
                <div>
                  <div className={styles.fieldTitle}>
                    <label htmlFor="home-count">줄마다 표시할 최대 영상 수</label>
                    {helpButton("줄마다 표시할 최대 영상 수", "옆으로 넘겨 볼 수 있는 영상 수입니다. 새로 추가한 영상과 이어서 보기는 최대 8개까지 표시합니다.")}
                  </div>
                  <select id="home-count" className="input-field" value={draft.count} onChange={event => setDraft({ ...draft, count: Number(event.target.value) })}>
                    {HOME_RAIL_COUNTS.map(count => <option value={count} key={count}>{count}개</option>)}
                  </select>
                </div>
              </div>
            </fieldset>
          </div>
          {saveFailed && <p role="alert">홈 화면 설정을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
          <div className={styles.settingsActions}>
            <button type="button" disabled={busy} title="기본 설정으로 되돌립니다. 저장을 눌러야 적용됩니다." className="btn btn-ghost btn-sm" onClick={() => setDraft(DEFAULT_HOME_PREFERENCES)}>기본값</button>
            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">{busy ? "저장 중…" : "저장"}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
