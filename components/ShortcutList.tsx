export type Shortcut = [key: string, description: string];

/** 키 | 기능 두 열 목록. tooltip이면 바로 앞 버튼에 마우스를 올렸을 때만 보인다 (globals.css .shortcut-tooltip) */
export default function ShortcutList({ items, tooltip = false, id }: { items: Shortcut[]; tooltip?: boolean; id?: string }) {
  return (
    <dl id={id} className={`shortcut-help${tooltip ? " shortcut-tooltip" : ""}`} aria-hidden={tooltip || undefined}>
      {items.map(([key, desc]) => (
        <div key={key} className="shortcut-row">
          <dt><kbd className="kbd">{key}</kbd></dt>
          <dd>{desc}</dd>
        </div>
      ))}
    </dl>
  );
}
