"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";

type Fact = [string, string];

export interface PersonProfileView {
  wikiUrl: string | null;
  summary: string;
  facts: Fact[];
  /** 마지막으로 나무위키에서 가져온 날짜 (표시용 문자열) */
  fetchedOn: string | null;
}

interface PersonProfileProps {
  personId: string;
  profile: PersonProfileView | null;
  canEdit: boolean;
  /** 직접 올린 프로필 사진이 있으면 가져온 사진을 쓰지 않는다 */
  hasPhoto: boolean;
}

interface Draft {
  wikiUrl: string;
  summary: string;
  facts: Fact[];
  /** 나무위키에서 가져온 내용이 들어 있으면 true */
  fetched: boolean;
  imageUrl: string | null;
  useImage: boolean;
}

const toDraft = (profile: PersonProfileView | null): Draft => ({
  wikiUrl: profile?.wikiUrl ?? "",
  summary: profile?.summary ?? "",
  facts: profile?.facts.length ? profile.facts : [["", ""]],
  fetched: false,
  imageUrl: null,
  useImage: true,
});

/** 인물 페이지의 소개·프로필 표. 관리자는 나무위키 주소로 가져오거나 직접 고칠 수 있다 */
export default function PersonProfile({ personId, profile, canEdit, hasPhoto }: PersonProfileProps) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const hasContent = Boolean(profile && (profile.summary || profile.facts.length));
  if (!draft && !hasContent && !profile?.wikiUrl && !canEdit) return null;

  const request = async (url: string, init: RequestInit) => {
    setBusy(true);
    try {
      const res = await fetch(url, init);
      // 서버가 JSON 대신 HTML(404 페이지 등)을 돌려주면 상태 코드를 보여 원인을 알 수 있게 한다
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || `서버가 요청을 처리하지 못했습니다 (${res.status})`);
      return data;
    } catch (error) {
      toast(error instanceof Error ? error.message : "요청을 처리하지 못했습니다", "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const fetchWiki = async () => {
    if (!draft) return;
    const data = await request(`/api/persons/${personId}/profile/fetch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wikiUrl: draft.wikiUrl }),
    });
    if (!data) return;
    setDraft({ ...draft, wikiUrl: data.wikiUrl, summary: data.summary, facts: data.facts.length ? data.facts : [["", ""]], fetched: true, imageUrl: data.imageUrl });
    toast(`항목 ${data.facts.length}개를 가져왔습니다. 확인한 뒤 저장해 주세요`, "info");
  };

  const save = async () => {
    if (!draft) return;
    const data = await request(`/api/persons/${personId}/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        wikiUrl: draft.wikiUrl,
        summary: draft.summary,
        facts: draft.facts,
        fetched: draft.fetched,
        imageUrl: !hasPhoto && draft.useImage ? draft.imageUrl : null,
      }),
    });
    if (!data) return;
    const wantedPhoto = !hasPhoto && draft.useImage && Boolean(draft.imageUrl);
    if (wantedPhoto && !data.photoSaved) toast("정보는 저장했지만 사진을 받지 못했습니다. 사진은 직접 올려 주세요", "error");
    else toast(data.photoSaved ? "정보와 프로필 사진을 저장했습니다" : "정보를 저장했습니다", "success");
    setDraft(null);
    router.refresh();
  };

  const remove = async () => {
    if (!(await request(`/api/persons/${personId}/profile`, { method: "DELETE" }))) return;
    toast("정보를 지웠습니다", "info");
    setDraft(null);
    router.refresh();
  };

  const setFact = (index: number, part: 0 | 1, value: string) => {
    if (!draft) return;
    const facts = draft.facts.map((fact, i) => (i === index ? (part === 0 ? [value, fact[1]] : [fact[0], value]) as Fact : fact));
    setDraft({ ...draft, facts });
  };

  if (draft) {
    return (
      <section className="card person-profile is-editing" aria-label="인물 정보 편집">
        <form className="person-profile-form" onSubmit={e => { e.preventDefault(); save(); }}>
          <label className="field-label" htmlFor="profile-wiki">나무위키 문서 주소</label>
          <div className="person-profile-fetch">
            <input
              id="profile-wiki"
              className="input-field"
              type="url"
              inputMode="url"
              placeholder="https://namu.wiki/w/나영(LIGHTSUM)"
              value={draft.wikiUrl}
              onChange={e => setDraft({ ...draft, wikiUrl: e.target.value })}
            />
            <button type="button" className="btn btn-secondary" onClick={fetchWiki} disabled={busy || !draft.wikiUrl.trim()}>
              <Icon name="download" size={15} />
              가져오기
            </button>
          </div>

          {draft.imageUrl && !hasPhoto && (
            <label className="person-profile-image-option">
              <input type="checkbox" checked={draft.useImage} onChange={e => setDraft({ ...draft, useImage: e.target.checked })} />
              {/* eslint-disable-next-line @next/next/no-img-element -- 저장 전 미리보기라 외부 주소를 그대로 보여 준다 */}
              <img src={draft.imageUrl} alt="" referrerPolicy="no-referrer" />
              가져온 사진을 프로필 사진으로 쓰기
            </label>
          )}

          <label className="field-label" htmlFor="profile-summary">소개</label>
          <textarea id="profile-summary" className="input-field" rows={4} maxLength={2000} value={draft.summary} onChange={e => setDraft({ ...draft, summary: e.target.value })} />

          <span className="field-label">프로필 항목</span>
          <ul className="person-fact-editor">
            {draft.facts.map((fact, index) => (
              <li key={index}>
                <input className="input-field" aria-label={`항목 ${index + 1} 이름`} placeholder="예: 생년월일" maxLength={30} value={fact[0]} onChange={e => setFact(index, 0, e.target.value)} />
                <textarea className="input-field" aria-label={`항목 ${index + 1} 내용`} rows={1} maxLength={300} value={fact[1]} onChange={e => setFact(index, 1, e.target.value)} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ ...draft, facts: draft.facts.filter((_, i) => i !== index) })} aria-label={`항목 ${index + 1} 지우기`}>
                  <Icon name="x" size={14} />
                </button>
              </li>
            ))}
          </ul>
          {draft.facts.length < 30 && (
            <button type="button" className="btn btn-ghost btn-sm person-fact-add" onClick={() => setDraft({ ...draft, facts: [...draft.facts, ["", ""]] })}>
              <Icon name="plus" size={14} />
              항목 추가
            </button>
          )}

          <div className="person-profile-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>저장</button>
            <button type="button" className="btn btn-ghost" onClick={() => setDraft(null)} disabled={busy}>취소</button>
            {profile && (
              <button type="button" className="btn btn-ghost person-profile-delete" onClick={remove} disabled={busy}>
                <Icon name="trash" size={15} />
                정보 지우기
              </button>
            )}
          </div>
        </form>
      </section>
    );
  }

  return (
    <section className="card person-profile" aria-labelledby="person-profile-title">
      <div className="person-profile-head">
        <h2 className="section-title" id="person-profile-title">
          <Icon name="info" size={18} />
          프로필
        </h2>
        {canEdit && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(toDraft(profile))}>
            <Icon name={hasContent ? "pencil" : "plus"} size={14} />
            {hasContent ? "정보 고치기" : "정보 추가"}
          </button>
        )}
      </div>

      {profile?.summary && <p className="person-summary">{profile.summary}</p>}
      {profile && profile.facts.length > 0 && (
        <dl className="person-facts">
          {profile.facts.map(([label, value], index) => (
            <div key={index} className="person-fact">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!hasContent && canEdit && <p className="person-profile-empty">나무위키 주소를 넣으면 소개와 프로필 표를 가져올 수 있어요. 직접 적어도 됩니다.</p>}

      {profile?.wikiUrl && (
        <p className="person-profile-source">
          <a href={profile.wikiUrl} target="_blank" rel="noreferrer">
            <Icon name="externalLink" size={13} />
            나무위키에서 보기
          </a>
          {profile.fetchedOn && <span>출처: 나무위키 · {profile.fetchedOn} 기준 (나이·햇수는 그날 기준)</span>}
        </p>
      )}
    </section>
  );
}
