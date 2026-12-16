"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { musicShows, showGroups } from "@/lib/person-collection-shared";
import { confirmStage } from "./actions";
import styles from "./StageGuide.module.css";

export function StageGuidePicker({ people, person, songs, song }: {
  people: { id: string; name: string }[]; person: string; songs: string[]; song: string;
}) {
  const router = useRouter();
  return <div className={styles.picker}>
    <label className="field" htmlFor="stage-person">
      <span className="field-label">가수</span>
      <select id="stage-person" className="input-field" value={person} onChange={event => {
        const id = event.target.value;
        router.push(id ? `/discover/stages?${new URLSearchParams({ person: id })}` : "/discover/stages");
      }}>
        <option value="">가수 선택</option>
        {people.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>
    <label className="field" htmlFor="stage-song">
      <span className="field-label">곡</span>
      <select id="stage-song" className="input-field" value={song} disabled={!songs.length} onChange={event => {
        router.push(`/discover/stages?${new URLSearchParams({ person, song: event.target.value })}`);
      }}>
        {!songs.length && <option value="">확인된 곡 없음</option>}
        {songs.map(title => <option key={title} value={title}>{title}</option>)}
      </select>
    </label>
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
