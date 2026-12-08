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
