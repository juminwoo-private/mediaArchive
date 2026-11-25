"use client";

import { useState, type PointerEvent } from "react";
import Image from "next/image";
import Icon from "@/components/Icon";
import { MAX_OUTFIT_PEOPLE, newOutfitPerson, outfitPersonName, type OutfitBounds, type OutfitPerson } from "@/lib/outfits-shared";

interface Props {
  src: string;
  alt: string;
  people: OutfitPerson[];
  selectedId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onChange?: (people: OutfitPerson[]) => void;
  productMarkers?: { id: string; number: string; label: string; bounds: OutfitBounds }[];
  activeProduct?: string;
}

export default function OutfitPeople({ src, alt, people, selectedId, busy, onSelect, onChange, productMarkers = [], activeProduct }: Props) {
  const [drawing, setDrawing] = useState(false);
  const [drag, setDrag] = useState<{ startX: number; startY: number; bounds: OutfitBounds } | null>(null);
  const selected = people.find(person => person.id === selectedId);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  };
  const dragBounds = (event: PointerEvent<HTMLDivElement>): OutfitBounds => {
    const p = point(event);
    return { x: Math.min(drag!.startX, p.x), y: Math.min(drag!.startY, p.y), width: Math.abs(p.x - drag!.startX), height: Math.abs(p.y - drag!.startY) };
  };
  const add = (bounds?: OutfitBounds) => {
    if (!onChange || busy || people.length >= MAX_OUTFIT_PEOPLE) return;
    const labelIndex = Array.from({ length: MAX_OUTFIT_PEOPLE }, (_, i) => i).find(i => !people.some(person => person.label === `인물 ${String.fromCharCode(65 + i)}`)) ?? people.length;
    const person = newOutfitPerson(labelIndex, bounds);
    onChange([...people, person]); onSelect(person.id); setDrawing(false);
  };
  const update = (changes: Partial<OutfitPerson>) => {
    if (selected && onChange) onChange(people.map(person => person.id === selected.id ? { ...person, ...changes } : person));
  };
  const regionStyle = (b: OutfitBounds) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` });

  return <section className="outfit-people" aria-label="사진 속 인물 태그">
    <div className={`outfit-tag-photo${drawing ? " is-drawing" : ""}`} onPointerDown={event => {
      if (!drawing || !onChange || busy || event.button !== 0) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      const p = point(event); setDrag({ startX: p.x, startY: p.y, bounds: { ...p, width: 0, height: 0 } });
    }} onPointerMove={event => { if (drag) setDrag({ ...drag, bounds: dragBounds(event) }); }} onPointerUp={event => {
      if (!drag) return;
      const bounds = dragBounds(event); setDrag(null);
      if (bounds.width >= .02 && bounds.height >= .02) add(bounds);
    }} onPointerCancel={() => setDrag(null)}>
      <Image src={src} alt={alt} width={1280} height={1280} unoptimized draggable={false} />
      {people.map(person => <button key={person.id} type="button" className={`outfit-person-region${person.id === selectedId ? " is-selected" : ""}`} style={regionStyle(person.bounds)} aria-label={`${outfitPersonName(person)}의 착용 제품 보기`} aria-pressed={person.id === selectedId} disabled={busy || drawing} onClick={() => onSelect(person.id)}>
        <span>{person.id === selectedId && <Icon name="check" size={13} />}{outfitPersonName(person)}{!person.confirmed && " · 이름 미확인"}</span>
      </button>)}
      {drag && <div className="outfit-person-region is-preview" style={regionStyle(drag.bounds)} />}
      {productMarkers.map(({ id, number, label, bounds }) => (
        <a key={id} id={`${id}-marker`} href={`#${id}`} className={`outfit-photo-marker${id === activeProduct ? " is-highlighted" : ""}`}
          style={{ left: `clamp(0.9rem, ${(bounds.x + bounds.width / 2) * 100}%, 100% - 0.9rem)`, top: `clamp(0.9rem, ${(bounds.y + bounds.height / 2) * 100}%, 100% - 0.9rem)` }}
          title={label} aria-label={`제품 ${number} · ${label} 정보 보기`}>
          {number}
        </a>
      ))}
    </div>
    <div className="outfit-person-tabs" aria-label="착용 인물 필터">
      <button type="button" aria-pressed={!selectedId} disabled={busy} onClick={() => onSelect("")}>전체</button>
      {people.map(person => <button key={person.id} type="button" aria-pressed={person.id === selectedId} disabled={busy} onClick={() => onSelect(person.id)}>{outfitPersonName(person)}</button>)}
      <button type="button" aria-pressed={selectedId === "unassigned"} disabled={busy} onClick={() => onSelect("unassigned")}>착용자 미지정</button>
    </div>
    {onChange && <div className="outfit-person-tools">
      <div className="outfit-actions">
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={drawing} disabled={busy || people.length >= MAX_OUTFIT_PEOPLE} onClick={() => { setDrawing(!drawing); setDrag(null); }}>{drawing ? "영역 지정 취소" : "사진에서 인물 영역 지정"}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || people.length >= MAX_OUTFIT_PEOPLE} onClick={() => add()}>인물 태그 추가</button>
      </div>
      <p className="outfit-hint">{drawing ? "사진에서 한 사람을 감싸도록 드래그하세요." : "인물 영역을 지정하고 이름을 입력하세요. 태그를 누르면 해당 인물의 제품만 표시됩니다."}</p>
      {selected && <fieldset className="outfit-person-editor" disabled={busy}><legend>{selected.label} 편집</legend>
        <label className="field"><span className="field-label">인물 이름</span><input className="input-field" maxLength={80} value={selected.name} placeholder="예: 카리나" onChange={event => update({ name: event.target.value, confirmed: false })} /></label>
        <label className="outfit-person-check"><input type="checkbox" checked={selected.confirmed} disabled={!selected.name.trim()} onChange={event => update({ confirmed: event.target.checked })} />사진 속 인물이 이 이름과 일치함을 확인</label>
        <details><summary>영역 위치·크기 조정</summary><div className="outfit-region-fields">{(["x", "y", "width", "height"] as const).map(key => <label key={key} className="field"><span className="field-label">{{ x: "왼쪽", y: "위쪽", width: "너비", height: "높이" }[key]} (%)</span><input type="number" className="input-field" min={key === "x" || key === "y" ? 0 : 2} max={100} step={.1} value={Math.round(selected.bounds[key] * 1000) / 10} onChange={event => {
          const value = Number(event.target.value) / 100;
          if (!Number.isFinite(value)) return;
          const b = { ...selected.bounds };
          b[key] = Math.max(key === "x" || key === "y" ? 0 : .02, Math.min(value, key === "x" ? 1 - b.width : key === "y" ? 1 - b.height : key === "width" ? 1 - b.x : 1 - b.y));
          update({ bounds: b, confirmed: false });
        }} /></label>)}</div></details>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(people.filter(person => person.id !== selected.id)); onSelect(""); }}>이 인물 태그 제외</button>
      </fieldset>}
    </div>}
  </section>;
}
