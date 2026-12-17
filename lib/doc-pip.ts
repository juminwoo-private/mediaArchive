/**
 * 문서 화면 속 화면(Document Picture-in-Picture, PC 크롬·엣지): 작은 창에 페이지 일부를 띄운다.
 * 휴대폰 브라우저·파이어폭스·사파리에는 없어서 undefined.
 */
type DocumentPictureInPicture = { requestWindow(options?: { width?: number; height?: number }): Promise<Window>; window: Window | null };

export const documentPip = () =>
  typeof window === "undefined" ? undefined : (window as Window & { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture;

/** 작은 창을 열고 이 페이지의 스타일·제목을 옮겨 둔다. 클릭 직후 바로 불러야 한다 (사이에 await가 있으면 브라우저가 거절할 수 있음) */
export async function openDocPipWindow(size: { width: number; height: number }): Promise<Window> {
  const api = documentPip();
  if (!api) throw new Error("document picture-in-picture unavailable");
  const win = await api.requestWindow(size);
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = win.document.createElement("style");
      style.textContent = Array.from(sheet.cssRules, rule => rule.cssText).join("\n");
      win.document.head.append(style);
    } catch {
      if (!sheet.href) continue;
      const link = win.document.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      win.document.head.append(link);
    }
  }
  win.document.title = document.title;
  win.document.body.className = "pip-doc";
  return win;
}

// ── 화면 속 화면 창 넘겨주기 ──────────────────────
// 다음·이전 영상으로 바뀌면 지금 플레이어는 사라지고 새 플레이어(내 파일 영상·유튜브)가 생긴다. 그 사이 창을 잠깐 맡겨 두고,
// 새 플레이어가 받아 가면 창 안에서 이어 튼다. 아무도 안 받으면(재생 화면이 아닌 곳으로 이동 등) 닫는다
const PIP_HANDOFF_MS = 15_000;
export interface ParkedPipSession<T = unknown> {
  kind: string;
  data: T;
  destroy: () => void;
}
let parkedPip: { win: Window; timer: number; session?: ParkedPipSession } | null = null;
export function parkPipWindow(win: Window, session?: ParkedPipSession) {
  if (parkedPip) {
    window.clearTimeout(parkedPip.timer);
    if (parkedPip.session && parkedPip.session !== session) {
      try { parkedPip.session.destroy(); } catch {}
    }
    if (parkedPip.win !== win) parkedPip.win.close();
  }
  if (!session) win.document.body.replaceChildren();
  const timer = window.setTimeout(() => {
    if (parkedPip?.win === win) {
      const stale = parkedPip.session;
      parkedPip = null;
      if (stale) {
        try { stale.destroy(); } catch {}
      }
    }
    win.close();
  }, PIP_HANDOFF_MS);
  parkedPip = { win, timer, session };
}
export function takeParkedPipEntry(): { win: Window; session?: ParkedPipSession } | null {
  const parked = parkedPip;
  if (!parked) return null;
  parkedPip = null;
  window.clearTimeout(parked.timer);
  if (parked.win.closed) {
    if (parked.session) {
      try { parked.session.destroy(); } catch {}
    }
    return null;
  }
  return { win: parked.win, session: parked.session };
}
export function takeParkedPipWindow(): Window | null {
  const entry = takeParkedPipEntry();
  if (!entry) return null;
  if (entry.session) {
    try { entry.session.destroy(); } catch {}
    entry.win.document.body.replaceChildren();
  }
  return entry.win;
}
