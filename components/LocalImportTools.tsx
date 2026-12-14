"use client";

import { useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import { useSession } from "@/app/providers";
import { formatFileSize } from "@/lib/format-file-size";
import type { scanLocalFolder } from "@/lib/local-import";
import type { ReconnectSelection } from "@/lib/media-reconnect";

type Scan = Awaited<ReturnType<typeof scanLocalFolder>>;
type Notice = { text: string; error?: boolean };
const eligibleForImport = (item: Scan["items"][number]) => item.status === "new" || item.status === "candidate";

export default function LocalImportTools({ savedPath, onReconnected }: { savedPath: string; onReconnected: () => void }) {
  const session = useSession();
  const [draft, setDraft] = useState<string | null>(null);
  const [result, setResult] = useState<{ folder: string; data: Scan } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  if (session?.role !== "ADMIN") return null;

  const folder = draft ?? savedPath;
  const scan = result?.folder === folder.trim() ? result.data : null;
  const matches = scan?.missing.filter(media => media.candidates.length) ?? [];
  const uses = new Map<string, number>();
  for (const media of matches) for (const candidate of media.candidates) uses.set(candidate.path, (uses.get(candidate.path) ?? 0) + 1);
  const incomplete = scan && (scan.truncated || scan.unreadableFolders > 0 || scan.unreadableFiles > 0);
  const batch = (incomplete ? [] : matches).filter(media => media.sizeKnown && media.candidates.length === 1 && uses.get(media.candidates[0].path) === 1)
    .slice(0, 50).map(media => ({ id: media.id, path: media.candidates[0].path, previousPath: media.previousPath }));

  const request = async (url: string, init?: RequestInit) => {
    const response = await fetch(url, { cache: "no-store", ...init });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || "작업을 완료하지 못했습니다.");
    return data;
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try { await work(); }
    catch (error) { setNotice({ text: error instanceof Error ? error.message : "작업을 완료하지 못했습니다.", error: true }); }
    finally { setBusy(false); }
  };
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
    void run(async () => {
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
      setNotice({ text: [`${data.connected.length}개 다시 연결`, ...errors].join("\n"), error: Boolean(errors.length) });
    });
  };

  return (
    <section className="card" id="media-reconnect" aria-labelledby="media-reconnect-title">
      <div className="card-header">
        <div>
          <h2 className="card-title" id="media-reconnect-title"><Icon name="folder" size={18} /> 옮긴 영상 다시 연결</h2>
          <p className="card-desc">영상을 옮긴 폴더를 확인한 뒤 기존 항목에 연결하세요. 재생목록과 이어보기, 인물·태그가 유지됩니다.</p>
        </div>
      </div>
      <div className="card-body stack">
        <form className="stack" onSubmit={event => { event.preventDefault(); void run(preview); }}>
          <label className="field">
            <span className="field-label">영상이 옮겨진 폴더</span>
            <input className="input-field" placeholder={String.raw`\\NAS\Media\Moved`} value={folder} disabled={busy} required
              onChange={event => { setDraft(event.target.value); setResult(null); setSelected(new Set()); setNotice(null); }} />
            <span className="field-hint">설정한 미디어 폴더 안에서 하위 폴더까지 찾습니다.</span>
          </label>
          <div className="btn-group"><button className="btn btn-secondary" disabled={busy || !folder.trim()}><Icon name="search" size={16} />{busy ? "확인 중…" : "폴더 확인"}</button></div>
        </form>
        {notice && <p className={`alert ${notice.error ? "alert-warning" : "alert-success"}`} role={notice.error ? "alert" : "status"} style={{ whiteSpace: "pre-line" }}>{notice.text}</p>}
        {scan && <>
          {scan.unavailable > 0 && <p className="alert alert-warning" role="status">이전 저장소에 연결할 수 없어 영상 {scan.unavailable}개의 원본을 확인하지 못했습니다. 연결을 확인한 뒤 다시 검사하세요. NAS 주소(IP)나 저장 폴더가 바뀌었다면 <a href="#settings-relocate">위 저장 경로의 기존 영상 경로 일괄 변경</a>을 사용하세요.</p>}
          {incomplete && <p className="field-hint" role="status">
            {scan.truncated && "최대 1,000개 폴더·파일을 검사했습니다. 하위 폴더를 나눠 확인할 수 있습니다. "}
            {scan.unreadableFolders > 0 && `하위 폴더 ${scan.unreadableFolders}개를 읽지 못했습니다. `}
            {scan.unreadableFiles > 0 && `파일 ${scan.unreadableFiles}개를 확인하지 못했습니다. `}
            후보를 한 개씩 확인해 연결할 수 있습니다.
          </p>}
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
          <details>
            <summary>새 파일 가져오기 · 파일 {scan.items.length}개</summary>
            <div className="stack">
              <p className="field-hint">같은 크기의 파일은 중복 후보로 표시되며 실제 등록할 때 파일 내용을 비교합니다.</p>
              <div><button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setSelected(new Set(scan.items.filter(eligibleForImport).slice(0, 50).map(item => item.path)))}>미등록 파일 최대 50개 선택</button></div>
              <ul className="stack" style={{ maxHeight: 320, overflow: "auto", overflowWrap: "anywhere" }}>
                {scan.items.map(item => <li key={item.path}><label>
                  <input type="checkbox" disabled={busy || !eligibleForImport(item)} checked={selected.has(item.path)} onChange={event => {
                    const checked = event.target.checked;
                    setSelected(old => { const next = new Set(old); if (checked) next.add(item.path); else next.delete(item.path); return next; });
                  }} /> {item.name} · {formatFileSize(item.bytes)} · {item.status === "registered" ? "등록됨" : item.status === "reconnect" ? "다시 연결 후보" : item.status === "candidate" ? "중복 후보" : "새 파일"}
                </label></li>)}
              </ul>
              <div><button type="button" className="btn btn-primary" disabled={busy || !selected.size || selected.size > 50} onClick={() => void run(async () => {
                const data = await post({ action: "import", files: [...selected] });
                await preview();
                setNotice({ text: `등록 ${data.imported.length}개 · 내용 중복 ${data.duplicates.length}개 · 실패 ${data.errors.length}개${data.errors.length ? "\n" + data.errors.map((error: { error: string }) => error.error).join("\n") : ""}`, error: Boolean(data.errors.length) });
              })}>선택한 {selected.size}개 가져오기</button></div>
            </div>
          </details>
        </>}
      </div>
    </section>
  );
}
