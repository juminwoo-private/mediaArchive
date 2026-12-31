"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { WikiMember } from "@/lib/namu-wiki";
import { extractHtmlFromMhtml, isMhtml } from "@/lib/mhtml";

type Fact = [string, string];

export interface PersonProfileView {
  wikiUrl: string | null;
  summary: string;
  facts: Fact[];
  members: WikiMember[];
  /** 마지막으로 나무위키에서 가져온 날짜 (표시용 문자열) */
  fetchedOn: string | null;
}

interface PersonProfileProps {
  personId: string;
  personName?: string;
  profile: PersonProfileView | null;
  canEdit: boolean;
  /** 직접 올린 프로필 사진이 있으면 가져온 사진을 쓰지 않는다 */
  hasPhoto: boolean;
}

const MAX_HTML_BYTES = 5 * 1024 * 1024;
// 휴대폰 "페이지 다운로드"의 .mht는 그림까지 묶여 커지므로 파일은 더 크게 받고, 꺼낸 HTML만 5MB까지 보낸다
const MAX_MHT_BYTES = 30 * 1024 * 1024;

function wikiSourceLabel(url: string | null | undefined): string {
  if (!url) return "나무위키";
  try {
    return new URL(url).hostname.endsWith("wikipedia.org") ? "위키백과" : "나무위키";
  } catch {
    return "나무위키";
  }
}

interface Draft {
  wikiUrl: string;
  summary: string;
  facts: Fact[];
  members: WikiMember[];
  /** 나무위키에서 가져온 내용이 들어 있으면 true */
  fetched: boolean;
  imageUrl: string | null;
  useImage: boolean;
}

const toDraft = (profile: PersonProfileView | null): Draft => ({
  wikiUrl: profile?.wikiUrl ?? "",
  summary: profile?.summary ?? "",
  facts: profile?.facts.length ? profile.facts : [["", ""]],
  members: profile?.members ?? [],
  fetched: false,
  imageUrl: null,
  useImage: true,
});

/** 인물 페이지의 소개·프로필 표. 관리자는 위키백과 API·나무위키 주소·HTML 불러오기로 채우거나 직접 고칠 수 있다 */
export default function PersonProfile({ personId, personName, profile, canEdit, hasPhoto }: PersonProfileProps) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [htmlSource, setHtmlSource] = useState("");
  const htmlDetailsRef = useRef<HTMLDetailsElement>(null);

  const hasContent = Boolean(profile && (profile.summary || profile.facts.length || profile.members.length));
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
      const message = error instanceof Error ? error.message : "요청을 처리하지 못했습니다";
      toast(message, "error");
      if (/403/.test(message) && htmlDetailsRef.current) htmlDetailsRef.current.open = true;
      return null;
    } finally {
      setBusy(false);
    }
  };

  const applyFetched = (data: { wikiUrl?: string; summary: string; facts: Fact[]; members?: WikiMember[]; imageUrl: string | null }) => {
    if (!draft) return;
    setDraft({
      ...draft,
      wikiUrl: data.wikiUrl || draft.wikiUrl,
      summary: data.summary,
      facts: data.facts.length ? data.facts : [["", ""]],
      members: data.members ?? [],
      fetched: true,
      imageUrl: data.imageUrl,
    });
    toast(`가져온 정보: 항목 ${data.facts.length}개${data.members?.length ? ` · 멤버 ${data.members.length}명` : ""}. 확인한 뒤 저장해 주세요`, "info");
  };

  const fetchWiki = async () => {
    if (!draft) return;
    const data = await request(`/api/persons/${personId}/profile/fetch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wikiUrl: draft.wikiUrl }),
    });
    if (data) applyFetched(data);
  };

  const fetchWikipedia = async () => {
    if (!draft) return;
    const query = (personName || draft.wikiUrl).trim();
    if (!query) return;
    const data = await request(`/api/persons/${personId}/profile/fetch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "wikipedia", query }),
    });
    if (data) applyFetched(data);
  };

  const importHtml = async (source: string) => {
    if (!draft || !source.trim()) return;
    const rawHtml = isMhtml(source) ? extractHtmlFromMhtml(source) : source;
    if (!rawHtml?.trim()) {
      toast("MHT 파일에서 나무위키 페이지를 찾지 못했습니다", "error");
      return;
    }
    if (rawHtml.length > MAX_HTML_BYTES) {
      toast("페이지가 5MB를 초과합니다", "error");
      return;
    }
    const data = await request(`/api/persons/${personId}/profile/fetch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ html: rawHtml, wikiUrl: draft.wikiUrl }),
    });
    if (!data) return;
    applyFetched(data);
    setHtmlSource("");
  };

  const handleHtmlFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const mht = /\.mht(ml)?$/i.test(file.name);
    if (file.size > (mht ? MAX_MHT_BYTES : MAX_HTML_BYTES)) {
      toast(mht ? "파일이 30MB를 초과합니다" : "파일이 5MB를 초과합니다", "error");
      return;
    }
    const text = await file.text().catch(() => "");
    if (!text.trim()) {
      toast(mht ? "MHT 파일을 읽지 못했습니다" : "HTML 파일을 읽지 못했습니다", "error");
      return;
    }
    await importHtml(text);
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
        members: draft.members,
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
          <label className="field-label" htmlFor="profile-wiki">위키 문서 주소 (위키백과 · 나무위키)</label>
          <div className="person-profile-fetch">
            <input
              id="profile-wiki"
              className="input-field"
              type="url"
              inputMode="url"
              placeholder="https://ko.wikipedia.org/wiki/ITZY 또는 https://namu.wiki/w/..."
              value={draft.wikiUrl}
              onChange={e => setDraft({ ...draft, wikiUrl: e.target.value })}
            />
            <button type="button" className="btn btn-secondary" onClick={fetchWiki} disabled={busy || !draft.wikiUrl.trim()}>
              <Icon name="download" size={15} />
              가져오기
            </button>
          </div>

          <div className="person-profile-tools">
            {personName && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={fetchWikipedia} disabled={busy}>
                <Icon name="search" size={14} />
                위키백과에서 찾기 ({personName})
              </button>
            )}
          </div>

          <details ref={htmlDetailsRef} className="person-html-import">
            <summary>나무위키 HTML로 불러오기 (403 차단 시)</summary>
            <p className="field-hint">
              브라우저에서 연 나무위키 문서를 저장(PC는 Ctrl+S → .html, 휴대폰은 페이지 다운로드 → .mht)해 선택하거나 페이지 소스(Ctrl+U)를 붙여넣으면 소개·표·멤버·사진을 바로 추출합니다.
            </p>
            <div className="person-html-import-actions">
              <label className="btn btn-secondary btn-sm">
                <Icon name="folder" size={14} />
                .html·.mht 파일 선택
                <input type="file" accept=".html,.htm,.mht,.mhtml,text/html,multipart/related,message/rfc822" hidden disabled={busy} onChange={e => { void handleHtmlFile(e); }} />
              </label>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !htmlSource.trim()} onClick={() => { void importHtml(htmlSource); }}>
                <Icon name="download" size={14} />
                HTML에서 추출
              </button>
            </div>
            <textarea
              className="input-field"
              rows={4}
              aria-label="나무위키 페이지 HTML 소스"
              placeholder="<!DOCTYPE html>로 시작하는 나무위키 페이지 소스를 붙여넣으세요"
              value={htmlSource}
              onChange={e => setHtmlSource(e.target.value)}
            />
          </details>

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
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ ...draft, facts: draft.facts.filter((_, i) => i !== index) })} aria-label={`항목 ${index + 1} 지우기`} title="항목 지우기">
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

          {draft.members.length > 0 && <div className="person-members">
            <h3>멤버 {draft.members.length}명</h3>
            <p className="field-hint">위키의 멤버 표에 기재된 정보입니다. 확인·수정한 뒤 저장해 주세요.</p>
            <div className="person-member-grid">{draft.members.map((member, index) => <fieldset className="person-member" key={index}>
              <legend>{member.name}</legend>
              {([['name', '이름'], ['birthDate', '생년월일'], ['nationality', '국적'], ['position', '포지션']] as const).map(([field, label]) => <label className="field-label" key={field}>{label}
                <input className="input-field" aria-label={`멤버 ${index + 1} ${label}`} value={member[field]} maxLength={field === "position" ? 150 : field === "nationality" ? 100 : 40} onChange={e => setDraft({ ...draft, members: draft.members.map((m, at) => at === index ? { ...m, [field]: e.target.value } : m) })} />
              </label>)}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ ...draft, members: draft.members.filter((_, at) => at !== index) })}>{member.name} 제외</button>
            </fieldset>)}</div>
          </div>}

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
      {profile && profile.members.length > 0 && <section className="person-members" aria-label="그룹 멤버">
        <h3>멤버 <span>{profile.members.length}명</span></h3>
        <ul className="person-member-grid">{profile.members.map((member, index) => <li className="person-member" key={index}>
          <h4>{member.wikiUrl ? <a href={member.wikiUrl} target="_blank" rel="noreferrer">{member.name} <Icon name="externalLink" size={13} /></a> : member.name}</h4>
          <dl>{([['birthDate', '생년월일'], ['nationality', '국적'], ['position', '포지션']] as const).filter(([field]) => member[field]).map(([field, label]) => <div className="person-fact" key={field}><dt>{label}</dt><dd>{member[field]}</dd></div>)}</dl>
        </li>)}</ul>
      </section>}
      {!hasContent && canEdit && <p className="person-profile-empty">위키백과 자동 검색이나 나무위키 주소·HTML로 소개와 프로필 표·그룹 멤버를 가져올 수 있어요. 직접 적어도 됩니다.</p>}

      {profile?.wikiUrl && (
        <p className="person-profile-source">
          <a href={profile.wikiUrl} target="_blank" rel="noreferrer">
            <Icon name="externalLink" size={13} />
            {wikiSourceLabel(profile.wikiUrl)}에서 보기
          </a>
          {profile.fetchedOn && <span>출처: {wikiSourceLabel(profile.wikiUrl)} · {profile.fetchedOn} 기준 (나이·햇수는 그날 기준)</span>}
        </p>
      )}
    </section>
  );
}
