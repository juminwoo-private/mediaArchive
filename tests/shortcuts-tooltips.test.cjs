const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { modules, root } = require("./helpers.cjs");

function shortcutModule(t) {
  const listeners = {};
  const before = globalThis.document;
  globalThis.document = { addEventListener: (type, fn) => { listeners[type] = fn; } };
  t.after(() => { globalThis.document = before; });
  return { ...modules()("lib/shortcut-target"), listeners };
}
const target = tagName => ({ tagName, isContentEditable: false, closest: () => null });
const press = (tagName, extra = {}) => ({ key: "k", target: target(tagName), ...extra });

test("선택 상자를 마우스로 고른 뒤에도 재생 단축키가 듣고, Tab으로 옮겨 온 선택 상자는 제 키를 쓴다", t => {
  const { blocksShortcut, listeners } = shortcutModule(t);
  listeners.pointerdown();
  assert.equal(blocksShortcut(press("SELECT")), false);
  listeners.keydown({ key: "Tab" });
  assert.equal(blocksShortcut(press("SELECT")), true);
  listeners.keydown({ key: "k" });
  assert.equal(blocksShortcut(press("SELECT")), true, "Tab 뒤 다른 키를 눌러도 그대로");
});

test("글자를 쓰는 중이거나 대화 상자 안, 조합 키를 누른 때는 단축키를 막는다", t => {
  const { blocksShortcut } = shortcutModule(t);
  assert.equal(blocksShortcut(press("DIV")), false);
  for (const tag of ["INPUT", "TEXTAREA"]) assert.equal(blocksShortcut(press(tag)), true);
  assert.equal(blocksShortcut(press("DIV", { ctrlKey: true })), true);
  assert.equal(blocksShortcut(press("DIV", { isComposing: true })), true);
  assert.equal(blocksShortcut(press("DIV", { target: { ...target("DIV"), closest: () => ({}) } })), true);
});

// 그림만 있는 버튼은 마우스를 올렸을 때 무엇인지 알 수 있어야 한다
function hasOwnContent(node) {
  if (ts.isJsxText(node)) return /[\p{L}\p{N}]/u.test(node.text);
  if (ts.isJsxElement(node)) return node.children.some(hasOwnContent);
  if (ts.isJsxSelfClosingElement(node)) return !["Icon", "svg", "span"].includes(node.tagName.getText());
  if (ts.isJsxExpression(node)) return Boolean(node.expression) &&
    (!node.expression.getText().includes("<Icon") || /[가-힣]/.test(node.expression.getText()));
  return false;
}

test("그림만 있는 버튼에는 모두 툴팁이 있다", () => {
  const missing = [];
  for (const dir of ["app", "components"]) {
    for (const name of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (!name.endsWith(".tsx")) continue;
      const source = ts.createSourceFile(name, fs.readFileSync(path.join(root, dir, name), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      (function visit(node) {
        if (ts.isJsxElement(node) && ["button", "a", "Link", "summary"].includes(node.openingElement.tagName.getText())) {
          const attributes = node.openingElement.attributes.properties;
          // aria-describedby: 자체 도움말 풍선을 띄우는 버튼
          const explained = attributes.some(a => ts.isJsxSpreadAttribute(a) || ["title", "aria-describedby"].includes(a.name.getText()));
          if (!explained && !node.children.some(hasOwnContent)) {
            missing.push(`${dir}/${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      })(source);
    }
  }
  assert.deepEqual(missing, []);
});
