// 재생 화면 단축키를 지금 눌린 곳에서 받아도 되는지 정한다 (VideoPlayer·ExternalMediaPlayer·SceneBar 공용)

// 브라우저의 :focus-visible은 마우스로 누른 뒤에도 키를 하나 누르면 참이 되어 구분에 쓸 수 없다
let tabbed = false;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { tabbed = false; }, true);
  document.addEventListener("keydown", e => { if (e.key === "Tab") tabbed = true; }, true);
}

/** 지금 초점을 마우스·터치가 아니라 Tab 키로 옮겨 왔는지 */
export const focusedByTab = () => tabbed;

/** 조합 키·대화 상자·글자 입력 중이면 단축키를 막는다. 선택 상자는 마우스로 고른 뒤라면 막지 않는다 */
export function blocksShortcut(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return true;
  const target = e.target as HTMLElement | null;
  if (!target || target.closest('dialog, [role="dialog"][aria-modal="true"]')) return true;
  if (target.isContentEditable || ["INPUT", "TEXTAREA"].includes(target.tagName)) return true;
  return target.tagName === "SELECT" && focusedByTab();
}
