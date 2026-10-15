"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import Image from "next/image";
import Icon from "@/components/Icon";
import { formatDuration } from "@/lib/format-media";
import { outfitBoundsWithin, type Outfit, type OutfitBounds, type OutfitProduct } from "@/lib/outfits-shared";

export interface OutfitReference { outfitId: string; bounds?: OutfitBounds; }

function Region({ src, bounds, allowed, busy, onChange }: { src: string; bounds?: OutfitBounds; allowed?: OutfitBounds; busy: boolean; onChange: (bounds: OutfitBounds) => void }) {
  const [drag, setDrag] = useState<{ x: number; y: number; bounds: OutfitBounds } | null>(null);
  const [ratio, setRatio] = useState(1);
  const limit = allowed ?? { x: 0, y: 0, width: 1, height: 1 };
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(limit.x, Math.min(limit.x + limit.width, (event.clientX - rect.left) / rect.width)), y: Math.max(limit.y, Math.min(limit.y + limit.height, (event.clientY - rect.top) / rect.height)) };
  };
  const rectangle = (event: PointerEvent<HTMLDivElement>) => {
    const p = point(event);
    return { x: Math.min(drag!.x, p.x), y: Math.min(drag!.y, p.y), width: Math.abs(p.x - drag!.x), height: Math.abs(p.y - drag!.y) };
  };
  const visible = drag?.bounds ?? bounds;
  const style = (b: OutfitBounds) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` });
  return <div className="outfit-detail-region">
    <div className="outfit-tag-photo is-drawing" onPointerDown={event => {
      if (busy || event.button !== 0) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      const p = point(event); setDrag({ ...p, bounds: { ...p, width: 0, height: 0 } });
    }} onPointerMove={event => { if (drag) setDrag({ ...drag, bounds: rectangle(event) }); }} onPointerUp={event => {
      if (!drag) return;
      const b = rectangle(event); setDrag(null);
      if (b.width >= .02 && b.height >= .02 && outfitBoundsWithin(b, limit)) onChange(b);
    }} onPointerCancel={() => setDrag(null)}>
      <Image src={src} alt="제품 확대 영역 지정 사진" width={1280} height={1280} unoptimized draggable={false} onLoad={event => setRatio(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight)} />
      {allowed && <div className="outfit-focus-person" style={style(allowed)} />}
      {visible && <div className="outfit-person-region is-preview" style={style(visible)}><span>제품 확대 영역</span></div>}
    </div>
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onChange(limit)}>전체 {allowed ? "인물 " : "사진 "}영역으로 시작</button>
    {bounds && <>
      <div className="outfit-focus-preview" style={{ aspectRatio: ratio * bounds.width / bounds.height, width: `min(100%, ${Math.min(240, 360 * ratio * bounds.width / bounds.height)}px)` }} aria-label="분석할 제품 영역 미리보기">
        <Image src={src} alt="선택한 제품 확대 미리보기" width={1280} height={1280} unoptimized style={{ width: `${100 / bounds.width}%`, left: `${-bounds.x * 100 / bounds.width}%`, top: `${-bounds.y * 100 / bounds.height}%` }} />
      </div>
      <details><summary>확대 영역 수치 조정</summary><div className="outfit-region-fields">{(["x", "y", "width", "height"] as const).map(key => <label key={key} className="field"><span className="field-label">{{ x: "왼쪽", y: "위쪽", width: "너비", height: "높이" }[key]} (%)</span><input type="number" className="input-field" disabled={busy} step={.1} min={0} max={100} value={Math.round(bounds[key] * 1000) / 10} onChange={event => {
        const value = Number(event.target.value) / 100;
        const next = { ...bounds, [key]: value };
        if (Number.isFinite(value) && next.width >= .02 && next.height >= .02 && outfitBoundsWithin(next, limit)) onChange(next);
      }} /></label>)}</div></details>
    </>}
  </div>;
}

export default function OutfitProductFocus({ product, src, base, outfitId, outfits, allowed, busy, enabled, initiallyOpen = false, canAddScene = false, onAddScene, onChange, onAnalyze }: {
  product: OutfitProduct; src: string; base: string; outfitId: string; outfits: Outfit[]; allowed?: OutfitBounds;
  busy: boolean; enabled: boolean;
  /** 보기 화면의 "사진 추가하기"로 들어오면 펼친 채로 보여 준다 */
  initiallyOpen?: boolean;
  canAddScene?: boolean;
  /** 지금 재생 위치를 보조 장면으로 저장한다 (편집 내용 유지) */
  onAddScene?: () => Promise<Outfit | null>;
  onChange: (bounds: OutfitBounds) => void; onAnalyze: (references: OutfitReference[]) => void;
}) {
  const [references, setReferences] = useState<OutfitReference[]>([]);
  const [open, setOpen] = useState(initiallyOpen);
  const sectionRef = useRef<HTMLElement>(null);
  // 편집 화면이 그려지고 위쪽 사진이 자리를 잡은 뒤 이 제품의 사진 추가 영역으로 이동한다
  useEffect(() => {
    if (!initiallyOpen) return;
    const timer = setTimeout(() => sectionRef.current?.scrollIntoView({ block: "start", behavior: "instant" }), 400);
    return () => clearTimeout(timer);
  }, [initiallyOpen]);
  const addScene = async () => {
    const outfit = await onAddScene?.();
    // 새 장면은 바로 보조 사진으로 선택해 영역만 지정하면 되게 한다
    if (outfit) setReferences(current => current.length < 2 ? [...current, { outfitId: outfit.id }] : current);
  };
  return <section ref={sectionRef} className="outfit-product-focus" aria-label={`${product.category} 정밀 분석`}>
    <button type="button" className="btn btn-secondary btn-sm" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>{open ? "확대 사진 접기" : "제품 확대·보조 사진 분석"}</button>
    {product.photoRequests && <p className="outfit-photo-requests"><strong>사진 판별 안내</strong>{product.photoRequests}</p>}
    {open && <div className="outfit-focus-body">
      <p className="outfit-hint">사진에서 이 제품만 감싸도록 드래그하세요. 로고·장식은 포함하고 주변의 다른 의상은 줄여 주세요. 분석할 때 원본 영상에서 먼저 잘라 디테일을 보존합니다.</p>
      <Region src={src} bounds={product.detailBounds} allowed={allowed} busy={busy} onChange={onChange} />
      <fieldset disabled={busy}><legend>다른 각도의 보조 장면 · 최대 2장</legend>
        <p className="outfit-hint">같은 인물이 같은 제품을 착용한 장면만 선택하고, 각 사진에서도 제품 영역을 지정하세요.</p>
        {onAddScene && <>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !canAddScene || references.length >= 2} onClick={addScene}><Icon name="plus" size={14} />지금 재생 위치를 보조 장면으로 추가</button>
          <p className="outfit-hint">위 영상을 이 제품이 잘 보이는 장면(정면·옆면·로고)으로 옮긴 뒤 누르세요. 편집 중인 내용은 그대로 유지되고 자동 분석은 하지 않습니다.{!canAddScene && " 착장 사진이 영상당 최대 개수에 도달해 더 추가할 수 없습니다."}</p>
        </>}
        {outfits.filter(outfit => outfit.id !== outfitId).map(outfit => {
          const reference = references.find(reference => reference.outfitId === outfit.id);
          return <div key={outfit.id} className="outfit-focus-reference"><label className="outfit-person-check"><input type="checkbox" checked={Boolean(reference)} disabled={busy || (!reference && references.length >= 2)} onChange={event => setReferences(current => event.target.checked ? [...current, { outfitId: outfit.id }] : current.filter(item => item.outfitId !== outfit.id))} />{formatDuration(outfit.timeSec)} · 같은 인물의 같은 제품</label>
            {reference && <Region src={`${base}/${outfit.id}`} bounds={reference.bounds} busy={busy} onChange={bounds => setReferences(current => current.map(item => item.outfitId === outfit.id ? { ...item, bounds } : item))} />}
            {reference && !reference.bounds && <p className="outfit-hint">이 보조 사진에서도 제품 영역을 지정해 주세요.</p>}
          </div>;
        })}
        {outfits.length < 2 && <p className="outfit-hint">아직 다른 장면이 없습니다. 위 버튼으로 다른 각도의 장면을 추가해 주세요.</p>}
      </fieldset>
      <p className="outfit-hint">선택한 제품 영역 {1 + references.length}장을 Google에 보내 비교합니다. 판별이 어려우면 필요한 추가 사진을 안내합니다. 결과는 저장 버튼을 누를 때 반영됩니다.</p>
      <button type="button" className="btn btn-primary btn-sm" disabled={busy || !enabled || !product.detailBounds || references.some(reference => !reference.bounds)} onClick={() => onAnalyze(references)}>이 제품 정밀 분석</button>
    </div>}
  </section>;
}
