const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { modules } = require('./helpers.cjs');
let secretMode = false;
const load = modules({
  'next/navigation': { useRouter: () => ({ refresh() {} }) },
  '@/components/PersistentPlayer': { useClearPersistentPlayer: () => null },
  '@/components/Toast': { useToast: () => () => {} },
  '@/app/providers': { useSession: () => ({ id: 'owner', secretMode }) },
  '@/lib/use-taxonomy': { useTaxonomy: () => ({ personNames: [], tagNames: [] }) },
  '@/lib/use-downloads': { refreshDownloads() {} },
});
const Bar = load('components/BulkActionBar.tsx').default;
const props = { selectedIds: ['one', 'two'], onSelectAll() {}, onClearSelection() {}, onExit() {} };

test('보관함 공용 다중 선택 막대에서 숨기기를 제공하고 시크릿 모드에서는 해제도 제공한다', () => {
  secretMode = false;
  const normal = renderToStaticMarkup(React.createElement(Bar, props));
  assert.match(normal, />숨기기<\/button>/);
  assert.doesNotMatch(normal, /숨기기 해제/);
  secretMode = true;
  const secret = renderToStaticMarkup(React.createElement(Bar, props));
  assert.match(secret, />숨기기 해제<\/button>/);
});

test('선택한 영상이 없으면 숨기기·해제 버튼을 실행할 수 없다', () => {
  secretMode = true;
  const html = renderToStaticMarkup(React.createElement(Bar, { ...props, selectedIds: [] }));
  const disabled = html.match(/<button[^>]*disabled=""[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.ok(disabled.some(button => />숨기기<\/button>/.test(button)));
  assert.ok(disabled.some(button => />숨기기 해제<\/button>/.test(button)));
});
