"use client";

import PersonCollection from "@/components/PersonCollection";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Icon, { type IconName } from "@/components/Icon";
import PersonThumbnail from "@/components/PersonThumbnail";
import { useToast } from "@/components/Toast";
import { useTaxonomy, type TaxonomyItem } from "@/lib/use-taxonomy";

type Kind = "person" | "tag";

// mergeHint·emptyText: 받침에 따라 조사(과/와, 이/가)가 달라 문장을 따로 둔다
const KIND_INFO: Record<Kind, { title: string; icon: IconName; api: string; filterParam: string; mergeHint: string; emptyText: string; deleteNote: string }> = {
  person: {
    title: "인물", icon: "user", api: "/api/persons", filterParam: "person",
    mergeHint: "다른 인물과 같은 이름으로 바꾸면 두 항목이 하나로 합쳐집니다.",
    emptyText: "등록된 인물이 없습니다.",
    deleteNote: "영상은 남고 인물 지정 및 자동 수집 설정이 해제됩니다.",
  },
  tag: {
    title: "태그", icon: "tag", api: "/api/tags", filterParam: "tag",
    mergeHint: "다른 태그와 같은 이름으로 바꾸면 두 항목이 하나로 합쳐집니다.",
    emptyText: "등록된 태그가 없습니다.",
    deleteNote: "영상은 남고 이 태그만 떼어집니다.",
  },
};

/** 분류 관리 — 인물·태그 이름 바꾸기(같은 이름이면 합치기), 삭제 */
export default function TaxonomyManager({ initialCollectionPersonId }: { initialCollectionPersonId?: string }) {
  const { persons, tags, loaded, reload } = useTaxonomy({ withImages: true });

  if (!loaded) {
    return (
      <div className="stack" aria-busy="true" aria-label="불러오는 중">
        <div className="skeleton" style={{ height: 260, borderRadius: 16 }} />
        <div className="skeleton" style={{ height: 260, borderRadius: 16 }} />
      </div>
    );
  }

  return (
    <div className="stack">
      <TaxonomySection kind="person" items={persons} onChanged={reload} initialCollectionPersonId={initialCollectionPersonId} />
      <TaxonomySection kind="tag" items={tags} onChanged={reload} />
    </div>
  );
}

function TaxonomySection({
  kind,
  items,
  onChanged,
  initialCollectionPersonId,
}: {
  kind: Kind;
  items: TaxonomyItem[];
  onChanged: () => Promise<void>;
  initialCollectionPersonId?: string;
}) {
  const info = KIND_INFO[kind];
  const router = useRouter();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [newPerson, setNewPerson] = useState<string | null>(null);
  const [selected, setSelected] = useState<TaxonomyItem | null>(() =>
    kind === "person" && initialCollectionPersonId
      ? items.find(item => item.id === initialCollectionPersonId) ?? null
      : null,
  );
  const [overview, setOverview] = useState<Record<string, { enabled: boolean; waiting: number }>>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (kind !== "person") return;
    const controller = new AbortController();
    fetch("/api/manage/person-collection", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "overview" }), signal: controller.signal,
    }).then(res => res.ok ? res.json() : []).then(rows => {
      if (!controller.signal.aborted) setOverview(Object.fromEntries(rows.map((row: { id: string }) => [row.id, row])));
    }).catch(() => {});
    return () => controller.abort();
  }, [kind, revision]);

  const keyword = query.trim().toLowerCase();
  const visible = [...items]
    .filter(i => !keyword || i.name.toLowerCase().includes(keyword))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"));

  const send = async (url: string, init: RequestInit) => {
    setBusy(true);
    const res = await fetch(url, init).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      toast(data?.error ?? "요청을 처리하지 못했습니다.", "error");
      return null;
    }
    await onChanged();
    router.refresh();
    return data;
  };

  const rename = async (e: React.FormEvent, item: TaxonomyItem) => {
    e.preventDefault();
    const name = editName.trim();
    if (!name || name === item.name) {
      setEditingId(null);
      return;
    }
    const data = await send(`${info.api}/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (!data) return;
    setEditingId(null);
    toast(data.merged ? `"${item.name}"을(를) "${data.name}"에 합쳤습니다.` : "이름을 바꿨습니다.", "success");
  };

  const remove = async (item: TaxonomyItem) => {
    const data = await send(`${info.api}/${item.id}`, { method: "DELETE" });
    if (!data) return;
    setDeletingId(null);
    toast(`"${item.name}"을(를) 지웠습니다.`, "success");
  };

  const titleId = `manage-${kind}-title`;

  return (
    <section className="card" aria-labelledby={titleId}>
      <div className="card-header">
        <div>
          <h2 className="card-title" id={titleId}>
            <Icon name={info.icon} size={18} />
            {info.title}
            <span className="count-pill">{items.length}</span>
          </h2>
          <p className="card-desc">{info.mergeHint}</p>
          {kind === "person" && <p className="card-desc">자동 수집을 눌러 기준일 이후의 YouTube 영상을 등록할 수 있습니다.</p>}
        </div>
        {kind === "person" && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNewPerson("")}>
            <Icon name="plus" size={16} />인물 추가
          </button>
        )}
      </div>
      <div className="card-body">
        {newPerson !== null && (
          <form className="collection-create" onSubmit={async event => {
            event.preventDefault();
            if (busy || !newPerson.trim()) return;
            const person = await send("/api/manage/person-collection", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "create", name: newPerson }),
            });
            if (person) { setQuery(""); setNewPerson(null); setSelected(person); }
          }}>
            <input className="input-field" required maxLength={100} aria-label="추가할 인물 이름" placeholder="인물 이름"
              value={newPerson} onChange={e => setNewPerson(e.target.value)} />
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>추가 후 수집 설정</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setNewPerson(null)}>취소</button>
          </form>
        )}
        {items.length > 8 && (
          <div className="input-group">
            <Icon name="search" size={16} className="input-icon" />
            <input
              type="search"
              className="input-field"
              placeholder={`${info.title} 검색`}
              aria-label={`${info.title} 검색`}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>
        )}

        {visible.length === 0 ? (
          <p className="modal-status">{items.length === 0 ? info.emptyText : "검색 결과가 없습니다."}</p>
        ) : (
          <ul className="taxonomy-list">
            {visible.map(item => (
              <li key={item.id} className="taxonomy-row">
                {kind === "person" && <PersonThumbnail person={item} />}
                {editingId === item.id ? (
                  <form className="taxonomy-edit" onSubmit={e => rename(e, item)}>
                    <input
                      className="input-field"
                      aria-label={`${item.name} 새 이름`}
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      onKeyDown={e => { if (e.key === "Escape") setEditingId(null); }}
                      autoFocus
                    />
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !editName.trim()}>저장</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingId(null)}>취소</button>
                  </form>
                ) : deletingId === item.id ? (
                  <div className="inline-confirm" role="group" aria-label={`${item.name} 삭제 확인`}>
                    <span><strong>{item.name}</strong> 삭제 — {info.deleteNote}</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeletingId(null)} disabled={busy}>취소</button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => remove(item)} disabled={busy}>삭제</button>
                  </div>
                ) : (
                  <>
                    <Link
                      href={`/?${info.filterParam}=${encodeURIComponent(item.name)}`}
                      className="taxonomy-name"
                      title="이 항목의 영상 보기"
                    >
                      {kind === "tag" ? `#${item.name}` : item.name}
                    </Link>
                    <span className="count-pill" aria-label={`영상 ${item.count}개`}>{item.count}</span>
                    <span className="bulk-spacer" />
                    {kind === "person" && (
                      <button type="button" className="btn btn-sm collection-toggle"
                        data-enabled={overview[item.id]?.enabled || undefined}
                        aria-label={item.name + " YouTube 자동 수집 설정"}
                        title="YouTube 자동 수집 설정 및 후보 검토" onClick={() => setSelected(item)}>
                        {overview[item.id]?.enabled ? "수집 중" : overview[item.id] ? "정지됨" : "자동 수집"}
                        {!!overview[item.id]?.waiting && <span>{overview[item.id].waiting}</span>}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${item.name} 이름 바꾸기`}
                      title="이름 바꾸기 / 합치기"
                      onClick={() => { setEditingId(item.id); setEditName(item.name); setDeletingId(null); }}
                    >
                      <Icon name="pencil" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`${item.name} 삭제`}
                      title="삭제"
                      onClick={() => { setDeletingId(item.id); setEditingId(null); }}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {selected && <PersonCollection key={selected.id} person={selected}
        close={() => { setSelected(null); setRevision(n => n + 1); }}
        changed={() => { setRevision(n => n + 1); void onChanged(); router.refresh(); }} />}
    </section>
  );
}
