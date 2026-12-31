const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { modules, root } = require("./helpers.cjs");

const { nextMenuIndex, focusToRestore } = modules()("lib/popup-focus.ts");

test("메뉴 화살표 키는 처음과 끝에서 반대쪽으로 넘어가고 Home/End로 양 끝에 간다", () => {
  assert.equal(nextMenuIndex(-1, 3, "ArrowDown"), 0);
  assert.equal(nextMenuIndex(0, 3, "ArrowDown"), 1);
  assert.equal(nextMenuIndex(2, 3, "ArrowDown"), 0);
  assert.equal(nextMenuIndex(0, 3, "ArrowUp"), 2);
  assert.equal(nextMenuIndex(-1, 3, "ArrowUp"), 2);
  assert.equal(nextMenuIndex(1, 3, "Home"), 0);
  assert.equal(nextMenuIndex(1, 3, "End"), 2);
  assert.equal(nextMenuIndex(1, 3, "Enter"), null);
  assert.equal(nextMenuIndex(0, 0, "ArrowDown"), null);
});

test("팝업이 닫힐 때 포커스를 잃었을 때만 연 버튼으로 돌려준다", () => {
  const body = { id: "body" };
  const opener = { isConnected: true };
  assert.equal(focusToRestore(opener, body, body), opener);
  assert.equal(focusToRestore(opener, null, body), opener);
  // 다른 곳을 눌러 닫았으면 그쪽 포커스를 빼앗지 않는다
  assert.equal(focusToRestore(opener, { id: "other" }, body), null);
  // 연 버튼이 이미 화면에서 사라졌으면 돌려줄 곳이 없다
  assert.equal(focusToRestore({ isConnected: false }, body, body), null);
  assert.equal(focusToRestore(null, body, body), null);
  assert.equal(focusToRestore(body, body, body), null);
});

const source = file => fs.readFileSync(path.join(root, file), "utf8");

test("테마 빠른 전환 팝업은 열리면 안으로 포커스를 옮기고 Tab으로 벗어나면 닫힌다", () => {
  const popover = source("components/ThemeQuickSwitchPopover.tsx");
  assert.match(popover, /useReturnFocus\(true\)/);
  assert.match(popover, /\.focus\(\{ preventScroll: true \}\)/);
  assert.match(popover, /e\.key === "Tab"/);
});

test("재생 화면 더보기 메뉴는 열리면 첫 항목에 포커스를 두고 화살표·Tab·Esc를 처리한다", () => {
  const menu = source("components/PlayMoreMenu.tsx");
  assert.match(menu, /useReturnFocus\(open\)/);
  assert.match(menu, /nextMenuIndex\(/);
  assert.match(menu, /e\.key === "Tab"/);
});

test("재생목록 저장·링크 전환 확인·파일 선택 창은 닫히면 연 버튼으로 포커스를 돌려준다", () => {
  assert.match(source("components/AddToPlaylist.tsx"), /useReturnFocus\(open\)/);
  const convert = source("components/ConvertToLinkConfirm.tsx");
  assert.match(convert, /useReturnFocus\(true\)/);
  assert.match(convert, /aria-label="닫기" title="닫기" autoFocus/);
  assert.match(source("components/EditMediaForm.tsx"), /useReturnFocus\(showFileBrowser\)/);
});
