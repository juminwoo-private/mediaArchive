"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useSession } from "@/app/providers";
import { formatFileSize } from "@/lib/format-file-size";
import type { scanLocalFolder } from "@/lib/local-import";
import type { ReconnectSelection } from "@/lib/media-reconnect";

type Scan = Awaited<ReturnType<typeof scanLocalFolder>>;
type Item = Scan["items"][number];
type Card = "import" | "reconnect";
type Notice = { text: string; error?: boolean; card: Card; imported?: boolean };
const eligibleForImport = (item: Item) => item.status === "new" || item.status === "candidate";
// candidate: 등록된 영상과 크기가 같은 다른 이름의 파일. 같은 영상을 두 번 받아(두 서버 등) 이름 끝 작업 번호만 다른 중복 파일이 대부분이다
const STATUS_LABEL: Record<Item["status"], string> = { new: "새 영상", candidate: "이미 있는 영상(중복 파일)", registered: "이미 등록", reconnect: "다시 연결 후보" };
const IMPORT_LIMIT = 50;

/**
 * 같이 쓰기를 켜기 전에 받은 영상의 정보 파일(`영상이름.info.json`)을 NAS에 한 번에 남긴다 (설정 저장 경로 카드, 같이 쓰기를 켰을 때).
 * 다른 PC의 서버가 그 영상을 가져갈 때 인물·태그·메모·시크릿을 그대로 쓴다
 */
export function WriteInfoFilesButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const write = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/library/import", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "write-info-files", confirm: true }) });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "정보 파일을 남기지 못했습니다.");
      setMessage({ text: `정보 파일 ${data.written}개를 새로 남겼습니다 (이미 있음 ${data.existing}개${data.failed ? ` · 실패 ${data.failed}개, NAS 연결을 확인하세요` : ""}).`, error: data.failed > 0 });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "정보 파일을 남기지 못했습니다.", error: true });
    } finally { setBusy(false); }
  };
  return <div className="stack">
    <p className="field-hint">같이 쓰기를 켜기 전에 받은 영상은 정보 파일이 없습니다. 한 번 남겨 두면 다른 서버가 가져올 때 인물·태그를 그대로 씁니다.</p>
    <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void write()}>{busy ? "남기는 중…" : "NAS에 정보 파일 남기기"}</button></div>
    {message && <p className={`alert ${message.error ? "alert-warning" : "alert-success"}`} role="status">{message.text}</p>}
  </div>;
}

/**
 * 설정 화면 맨 아래 두 카드. 폴더를 한 번 읽은 결과(NAS는 4~5초)를 함께 쓴다.
 * - NAS에서 새 영상 가져오기: NAS·저장 폴더에 직접 올리거나 다른 PC의 서버가 받은 영상을 보관함에 등록
 * - 옮긴 영상 다시 연결: 등록된 영상의 파일을 옮겼을 때 새 위치를 찾아 기존 항목에 연결
 */
export default function LocalImportTools({ savedPath, onReconnected }: { savedPath: string; onReconnected: () => void }) {
  const session = useSession();
  const [draft, setDraft] = useState<string | null>(null);
  const [result, setResult] = useState<{ folder: string; data: Scan } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showRegistered, setShowRegistered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // 정보가 비어 있는 가져온 영상 수 (예전에 가져온 영상의 "N개 정보 채우기"). 가져오기·채우기 뒤에 다시 센다
  const [fillable, setFillable] = useState<{ count: number; revision: number } | null>(null);
  const [fillRevision, setFillRevision] = useState(0);
  const isAdmin = session?.role === "ADMIN";
  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    fetch("/api/library/import?info=1", { cache: "no-store", signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (typeof data?.fillable === "number") setFillable({ count: data.fillable, revision: fillRevision }); })
      .catch(() => {});
    return () => controller.abort();
  }, [isAdmin, fillRevision]);
  if (!isAdmin) return null;

  const folder = draft ?? savedPath;
  const scan = result?.folder === folder.trim() ? result.data : null;
  const matches = scan?.missing.filter(media => media.candidates.length) ?? [];
  const uses = new Map<string, number>();
  for (const media of matches) for (const candidate of media.candidates) uses.set(candidate.path, (uses.get(candidate.path) ?? 0) + 1);
  const incomplete = scan && (scan.truncated || scan.unreadableFolders > 0 || scan.unreadableFiles > 0);
  const batch = (incomplete ? [] : matches).filter(media => media.sizeKnown && media.candidates.length === 1 && uses.get(media.candidates[0].path) === 1)
    .slice(0, 50).map(media => ({ id: media.id, path: media.candidates[0].path, previousPath: media.previousPath }));
  const count = (status: Item["status"]) => scan?.items.filter(item => item.status === status).length ?? 0;
  // 이미 등록된 파일과 중복 파일은 기본으로 숨기고 선택 버튼에도 넣지 않아 새 영상만 고르기 쉽게 한다
  // (중복 파일도 "이미 있는 것도 보기"를 켜면 직접 체크해 가져올 수 있고, 가져올 때 내용을 비교해 같은 영상이면 건너뛴다)
  const fresh = scan?.items.filter(item => item.status === "new") ?? [];
  const listed = scan ? (showRegistered ? scan.items : fresh) : [];

  const request = async (url: string, init?: RequestInit) => {
    const response = await fetch(url, { cache: "no-store", ...init });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || "작업을 완료하지 못했습니다.");
    return data;
  };
  const run = (card: Card, work: () => Promise<void>) => void (async () => {
    setBusy(true);
    setNotice(null);
    try { await work(); }
    catch (error) { setNotice({ text: error instanceof Error ? error.message : "작업을 완료하지 못했습니다.", error: true, card }); }
    finally { setBusy(false); }
  })();
  const preview = async () => {
    const data: Scan = await request(`/api/library/import?path=${encodeURIComponent(folder.trim())}`);
    setResult({ folder: folder.trim(), data });
    setSelected(new Set());
  };
  const post = (body: object) => request("/api/library/import", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, confirm: true }),
  });
  const reconnect = (selections: ReconnectSelection[], description: string) => {
    if (!window.confirm(description)) return;
    run("reconnect", async () => {
      const data: { connected: string[]; errors: { id: string; error: string }[] } = await post({ action: "reconnect-many", selections });
      if (data.connected.length) {
        onReconnected();
        // 연결 성공 항목부터 반영해 두면 NAS가 끊겨 재검사에 실패해도 중복 선택할 수 없다.
        const connected = new Set(data.connected);
        const connectedPaths = new Set(selections.filter(selection => connected.has(selection.id)).map(selection => selection.path));
        setResult(current => current && ({ ...current, data: { ...current.data,
          missing: current.data.missing.filter(media => !connected.has(media.id)).map(media => ({ ...media,
            candidates: media.candidates.filter(file => !connectedPaths.has(file.path)),
          })),
          items: current.data.items.map(item => connectedPaths.has(item.path) ? { ...item, status: "registered" } : item),
        } }));
        await preview().catch(() => {});
      }
      const errors = data.errors.map(error => `${matches.find(media => media.id === error.id)?.title ?? "영상"} · ${error.error}`);
      setNotice({ text: [`${data.connected.length}개 다시 연결`, ...errors].join("\n"), error: Boolean(errors.length), card: "reconnect" });
    });
  };

  const folderForm = (card: Card, label: string, button: string) => (
    <form className="stack" onSubmit={event => { event.preventDefault(); run(card, preview); }}>
      <label className="field">
        <span className="field-label">{label}</span>
        <input className="input-field" placeholder={String.raw`\\NAS\Media`} value={folder} disabled={busy} required
          onChange={event => { setDraft(event.target.value); setResult(null); setSelected(new Set()); setNotice(null); }} />
        <span className="field-hint">설정한 미디어 폴더 안에서 하위 폴더까지 찾습니다. NAS는 몇 초 걸릴 수 있습니다.</span>
      </label>
      <div className="btn-group"><button className="btn btn-secondary" disabled={busy || !folder.trim()}><Icon name="search" size={16} />{busy ? "확인 중…" : button}</button></div>
    </form>
  );
  const noticeFor = (card: Card) => notice?.card === card && <p className={`alert ${notice.error ? "alert-warning" : "alert-success"}`} role={notice.error ? "alert" : "status"} style={{ whiteSpace: "pre-line" }}>
    {notice.text}{notice.imported && <> <Link href="/?days=1">오늘 추가한 영상 보기</Link></>}
  </p>;
  const incompleteHint = incomplete && <p className="field-hint" role="status">
    {scan.truncated && "최대 1,000개 폴더·파일을 검사했습니다. 하위 폴더를 나눠 확인할 수 있습니다. "}
    {scan.unreadableFolders > 0 && `하위 폴더 ${scan.unreadableFolders}개를 읽지 못했습니다. `}
    {scan.unreadableFiles > 0 && `파일 ${scan.unreadableFiles}개를 확인하지 못했습니다. `}
  </p>;

  return (
    <>
      <section className="card" id="media-import" aria-labelledby="media-import-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="media-import-title"><Icon name="download" size={18} /> NAS에서 새 영상 가져오기</h2>
            <p className="card-desc">NAS나 저장 폴더에 직접 올린 영상을 보관함에 등록합니다. 다른 PC의 서버가 받은 영상도 여기서 가져옵니다.</p>
          </div>
        </div>
        <div className="card-body stack">
          {folderForm("import", "찾을 폴더", "새 영상 찾기")}
          {noticeFor("import")}
          {fillable && fillable.count > 0 && <div className="alert alert-warning stack" role="status">
            <div><strong>원본 링크·인물·태그가 비어 있는 가져온 영상 {fillable.count}개</strong></div>
            <p className="field-hint">비어 있는 칸만 채웁니다. 영상을 받은 서버가 NAS에 정보 파일을 남겼으면 그 인물·태그·메모를 그대로 쓰고, 없으면 이 서버 보관함에서 배운 규칙과 파일 이름으로 채웁니다. 직접 고친 제목, 이미 넣은 인물·태그는 그대로 둡니다.</p>
            <div><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => run("import", async () => {
              const data: { filled: number; info: number; learned: number; persons: number; tags: number } = await post({ action: "fill-info" });
              setFillRevision(revision => revision + 1);
              setNotice({ text: `영상 ${data.filled}개를 채웠습니다 (정보 파일로 ${data.info}개 · 보관함에서 배워 ${data.learned}개, 인물 ${data.persons}개 · 태그 ${data.tags}개).\n썸네일과 유튜브 제목은 작업 센터 "영상 정보 채우기"에서 받는 중입니다.`, card: "import", imported: data.filled > 0 });
            })}>{fillable.count}개 다시 채우기</button></div>
          </div>}
          {scan && <div className="stack">
            {incompleteHint}
            <div className="btn-group" role="status">
              <span className="badge">새 영상 {count("new")}개</span>
              {count("candidate") > 0 && <span className="badge badge-neutral">이미 있는 영상(중복 파일) {count("candidate")}개</span>}
              <span className="badge badge-neutral">이미 등록 {count("registered")}개</span>
              {count("reconnect") > 0 && <span className="badge badge-neutral">다시 연결 후보 {count("reconnect")}개</span>}
            </div>
            {fresh.length || showRegistered ? <>
              <p className="field-hint">영상을 받은 서버가 NAS에 정보 파일을 남겼으면 그 제목·인물·태그·메모·시크릿을 그대로 쓰고, 없으면 이 서버 보관함에서 배운 규칙(비어 있는 인물·태그만)과 파일 이름(원본 링크·제목·날짜)으로 채웁니다. 썸네일과 유튜브 제목은 가져온 뒤 뒤에서 받습니다.{showRegistered && " \"이미 있는 영상(중복 파일)\"은 등록된 영상과 크기가 같은 다른 이름의 파일로, 같은 영상을 두 번 받은 경우가 대부분입니다. 체크해 가져오면 파일 내용을 비교해 같은 영상이면 건너뜁니다."}</p>
              <ul className="stack" style={{ maxHeight: 320, overflow: "auto", overflowWrap: "anywhere" }}>
                {listed.map(item => <li key={item.path}><label>
                  <input type="checkbox" disabled={busy || !eligibleForImport(item)} checked={selected.has(item.path)} onChange={event => {
                    const checked = event.target.checked;
                    setSelected(old => { const next = new Set(old); if (checked) next.add(item.path); else next.delete(item.path); return next; });
                  }} /> {item.name} · {formatFileSize(item.bytes)} · {STATUS_LABEL[item.status]}
                </label></li>)}
              </ul>
            </> : <p>이 폴더에 새 영상이 없습니다.</p>}
            <label className="field-hint"><input type="checkbox" checked={showRegistered} onChange={event => {
              const show = event.target.checked;
              setShowRegistered(show);
              // 숨기면 안 보이는 중복 파일이 선택에 남지 않게 뺀다
              if (!show) setSelected(old => new Set([...old].filter(file => fresh.some(item => item.path === file))));
            }} /> 이미 등록·이미 있는 영상도 보기</label>
            {(fresh.length > 0 || selected.size > 0) && <div className="btn-group">
              {fresh.length > 0 && <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
                onClick={() => setSelected(new Set(fresh.slice(0, IMPORT_LIMIT).map(item => item.path)))}>
                새 영상 {Math.min(fresh.length, IMPORT_LIMIT)}개 선택{fresh.length > IMPORT_LIMIT ? ` (전체 ${fresh.length}개 중)` : ""}
              </button>}
              <button type="button" className="btn btn-primary" disabled={busy || !selected.size || selected.size > IMPORT_LIMIT} onClick={() => run("import", async () => {
                const data = await post({ action: "import", files: [...selected] });
                // 다시 읽으면 가져온 파일은 "이미 등록"이 되어, 50개가 넘을 때 위 선택 버튼이 다음 50개를 고른다
                await preview();
                setFillRevision(revision => revision + 1);
                const by: { info: number; learned: number; name: number } = data.filled;
                const filledNote = by.info + by.learned + by.name ? `\n정보 파일로 ${by.info}개 · 보관함에서 배워 ${by.learned}개 · 파일 이름에서만 ${by.name}개. 썸네일과 유튜브 제목은 작업 센터 "영상 정보 채우기"에서 받는 중입니다.` : "";
                setNotice({ text: `등록 ${data.imported.length}개 · 내용 중복 ${data.duplicates.length}개 · 실패 ${data.errors.length}개${data.errors.length ? "\n" + data.errors.map((error: { error: string }) => error.error).join("\n") : ""}${filledNote}`,
                  error: Boolean(data.errors.length), card: "import", imported: data.imported.length > 0 });
              })}>선택한 {selected.size}개 가져오기</button>
            </div>}
          </div>}
        </div>
      </section>

      <section className="card" id="media-reconnect" aria-labelledby="media-reconnect-title">
        <div className="card-header">
          <div>
            <h2 className="card-title" id="media-reconnect-title"><Icon name="folder" size={18} /> 옮긴 영상 다시 연결</h2>
            <p className="card-desc">등록된 영상의 파일을 다른 폴더로 옮겼을 때, 새 위치를 찾아 기존 항목에 연결합니다. 재생목록과 이어보기, 인물·태그가 유지됩니다. 새로 올린 영상은 위 &quot;NAS에서 새 영상 가져오기&quot;에서 등록하세요.</p>
          </div>
        </div>
        <div className="card-body stack">
          {folderForm("reconnect", "영상이 옮겨진 폴더", "폴더 확인")}
          {noticeFor("reconnect")}
          {scan && <>
            {scan.unavailable > 0 && <p className="alert alert-warning" role="status">이전 저장소에 연결할 수 없어 영상 {scan.unavailable}개의 원본을 확인하지 못했습니다. 연결을 확인한 뒤 다시 검사하세요. NAS 주소(IP)나 저장 폴더가 바뀌었다면 <a href="#settings-relocate">위 저장 경로의 기존 영상 경로 일괄 변경</a>을 사용하세요.</p>}
            {incomplete && <p className="field-hint" role="status">후보를 한 개씩 확인해 연결할 수 있습니다.</p>}
            {incompleteHint}
            <div className="stack">
              <h3>다시 연결할 후보 {matches.length}개</h3>
              <p className="field-hint">파일 이름과 저장된 크기로 후보를 찾습니다. 후보의 폴더와 파일을 확인한 뒤 연결하세요.</p>
              {batch.length > 1 && <div><button type="button" className="btn btn-primary" disabled={busy} onClick={() => reconnect(batch,
                `이름과 크기가 맞는 후보가 하나인 영상 ${batch.length}개를 연결할까요?\n영상과 후보 목록을 확인해 주세요.`)}>후보가 하나인 {batch.length}개 연결</button></div>}
              {matches.length ? <ul className="stack">
                {matches.map(media => <li className="tool-row" key={media.id}>
                  <div className="stack" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    <Link href={`/play/${media.id}`}><strong>{media.title}</strong></Link>
                    <p className="field-hint">이전 위치 <code>{media.previousPath}</code></p>
                    {media.candidates.map(candidate => <div key={candidate.path} className="stack">
                      <p><code>{candidate.path}</code> · {formatFileSize(candidate.bytes)}</p>
                      <div><button type="button" className="btn btn-secondary" disabled={busy} onClick={() => reconnect(
                        [{ id: media.id, path: candidate.path, previousPath: media.previousPath }],
                        `${media.title}을(를) 이 파일에 연결할까요?\n${candidate.path}\n${media.sizeKnown ? "파일 이름과 크기가 일치합니다." : "기존 크기 기록이 없어 파일 이름만 일치합니다."}`,
                      )}>이 파일로 연결</button></div>
                    </div>)}
                  </div>
                </li>)}
              </ul> : <p>이 폴더에서 연결할 후보를 찾지 못했습니다.</p>}
              {scan.missing.length > matches.length && <p className="field-hint">이 폴더에서 후보를 찾지 못한 영상 {scan.missing.length - matches.length}개</p>}
            </div>
          </>}
        </div>
      </section>
    </>
  );
}
