"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import Icon from "@/components/Icon";
import { MAX_OUTFIT_PRODUCTS, MAX_PRODUCT_IMAGE_BYTES, OUTFIT_CATEGORIES, OUTFIT_COMMERCE, OUTFIT_STATUS, needsMorePhotos, newOutfitProduct, normalizeOutfitImageUrl, outfitPersonName, resetWearerEvidence, type OutfitProduct, type OutfitPerson } from "@/lib/outfits-shared";

interface Props {
  products: OutfitProduct[];
  artist: string;
  busy?: boolean;
  onChange?: (products: OutfitProduct[]) => void;
  onUploadImage?: (product: OutfitProduct, file: File) => Promise<string>;
  people?: OutfitPerson[];
  selectedWearerId?: string;
  onSelectWearer?: (id: string) => void;
  renderFocus?: (product: OutfitProduct) => ReactNode;
  /** 편집 화면에서 처음부터 펼쳐 둘 제품 */
  focusId?: string;
  /** 보기 화면: 정밀 분석이 사진 부족으로 판단한 제품에 "사진 추가하기"를 보여 준다 (편집 권한자만) */
  onRequestPhotos?: (product: OutfitProduct) => void;
  photoMarkers?: ReadonlyMap<string, { id: string; number: string }>;
  onPhotoHighlight?: (kind: "pointer" | "focus", id: string | null) => void;
}

export default function OutfitProducts({ products, artist, busy = false, onChange, onUploadImage, people = [], selectedWearerId = "", onSelectWearer, renderFocus, focusId = "", onRequestPhotos, photoMarkers, onPhotoHighlight }: Props) {
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const [photoMessages, setPhotoMessages] = useState<Record<string, string>>({});
  async function uploadImage(item: OutfitProduct, file: File) {
    if (!onUploadImage || busy) return;
    try {
      if (file.size > MAX_PRODUCT_IMAGE_BYTES) throw new Error("사진은 5MB 이하로 첨부해 주세요.");
      setPhotoMessages(current => ({ ...current, [item.id]: "사진을 첨부하고 있습니다." }));
      const imageUrl = await onUploadImage(item, file);
      update(item.id, "imageUrl", imageUrl);
      setPhotoMessages(current => ({ ...current, [item.id]: "사진 파일을 저장했습니다. 아래 착장 정보 저장을 눌러 제품에 연결해 주세요." }));
    } catch (error) { setPhotoMessages(current => ({ ...current, [item.id]: error instanceof Error ? error.message : "사진을 첨부하지 못했습니다." })); }
  }
  const visible = products.filter(item => !selectedWearerId || (selectedWearerId === "unassigned" ? !item.wearerId : item.wearerId === selectedWearerId));
  const selectedWearer = people.find(person => person.id === selectedWearerId);
  const heading = selectedWearer ? `${outfitPersonName(selectedWearer)}의 착용 제품` : selectedWearerId === "unassigned" ? "착용자 미지정 제품" : "착용 제품";
  const wearerName = (item: OutfitProduct) => { const person = people.find(person => person.id === item.wearerId); return person ? outfitPersonName(person) : "착용자 미지정"; };
  const update = (id: string, key: keyof OutfitProduct, value: string) => onChange?.(products.map(item => {
    if (item.id !== id) return item;
    const changedSource = ["brand", "product", "sourceUrl", "category"].includes(key) && item[key] !== value;
    const changed = { ...item, [key]: value };
    if (key === "wearerId" && item.wearerId !== value) return resetWearerEvidence(changed);
    return { ...changed, ...(changedSource ? { evidence: "", sourceTitle: "", status: item.status === "confirmed" ? "estimated" as const : item.status } : {}) };
  }));
  const evidence = (item: OutfitProduct) => item.evidence && <details className="outfit-product-evidence"><summary>상품 확인 근거</summary>
    <blockquote className="outfit-evidence">{item.evidence}</blockquote>
    {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.sourceTitle || "근거 출처 열기"}<Icon name="externalLink" size={12} /></a>}
  </details>;
  const image = (item: OutfitProduct) => item.imageUrl && !failedImages.includes(item.imageUrl)
    ? <Image src={item.imageUrl} alt={`${item.brand} ${item.product || item.category} 제품 사진`.trim()} width={240} height={240} unoptimized referrerPolicy="no-referrer" onError={() => setFailedImages(current => [...current, item.imageUrl])} />
    : <span className="outfit-product-placeholder"><Icon name="image" size={24} /><span>{item.category}</span><small>{item.imageUrl ? "사진을 불러올 수 없습니다" : "제품 사진 미등록"}</small></span>;
  const field = (item: OutfitProduct, key: Exclude<keyof OutfitProduct, "wearerConfirmed" | "detailBounds">, label: string, placeholder = "", maxLength = 200) => <label className="field"><span className="field-label">{label}</span><input className="input-field" value={item[key] ?? ""} disabled={busy} maxLength={maxLength} type={key.endsWith("Url") && key !== "imageUrl" ? "url" : "text"} placeholder={placeholder} onChange={event => update(item.id, key, key === "imageUrl" ? normalizeOutfitImageUrl(event.target.value) : event.target.value)} /></label>;

  return <section className="outfit-products" aria-label={heading}>
    <div className="outfit-products-heading"><h3>{heading} <span>{visible.length}개</span></h3>
      {onChange && <button type="button" className="btn btn-secondary btn-sm" disabled={busy || products.length >= MAX_OUTFIT_PRODUCTS} onClick={() => onChange([...products, { ...newOutfitProduct(), ...(people.some(person => person.id === selectedWearerId) ? { wearerId: selectedWearerId, wearerConfirmed: false } : {}) }])}><Icon name="plus" size={14} />제품 추가</button>}
    </div>
    {!visible.length && <p className="outfit-products-empty">{onChange ? "선택한 인물의 의상을 분석하거나 제품을 추가해 주세요." : "이 인물에 연결된 제품이 없습니다."}</p>}
    <div className="outfit-product-list">{visible.map((item, index) => {
      const marker = photoMarkers?.get(item.id);
      return onChange ? <details key={item.id} className="outfit-product-editor" open={index === visible.length - 1 || item.id === focusId || undefined}>
        <summary><span className="outfit-product-number">{String(index + 1).padStart(2, "0")}</span><span><small>{item.category}</small><strong>{item.product || item.brand || "새 제품 정보"}</strong></span><Icon name="chevronDown" size={16} /></summary>
        <div className="outfit-product-editor-body">
          <label className="field"><span className="field-label">착용 인물</span><select className="input-field" value={item.wearerId || ""} disabled={busy} onChange={event => update(item.id, "wearerId", event.target.value)}><option value="">착용자 미지정</option>{people.map(person => <option key={person.id} value={person.id}>{outfitPersonName(person)}</option>)}</select></label>
          <label className="outfit-person-check"><input type="checkbox" checked={Boolean(item.wearerConfirmed)} disabled={busy || !item.wearerId} onChange={event => onChange(products.map(product => product.id === item.id ? { ...product, wearerConfirmed: event.target.checked } : product))} />이 제품을 선택한 인물이 착용했음을 확인</label>
          <div className="outfit-field-grid">
            <label className="field"><span className="field-label">제품 종류</span><select className="input-field" value={item.category} disabled={busy} onChange={event => update(item.id, "category", event.target.value)}>{OUTFIT_CATEGORIES.map(category => <option key={category}>{category}</option>)}</select></label>
            <label className="field"><span className="field-label">제품 확인 상태</span><select className="input-field" value={item.status} disabled={busy} onChange={event => update(item.id, "status", event.target.value)}>{Object.entries(OUTFIT_STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          </div>
          <div className="outfit-field-grid">{field(item, "brand", "브랜드", "브랜드명")}{field(item, "product", "상품명", "예: 화이트 리브드 민소매 탑")}</div>
          <label className="field"><span className="field-label">제품 디테일</span><textarea className="input-field" rows={2} value={item.description} maxLength={1500} disabled={busy} placeholder="디자인·패턴·핏 등 이 제품의 특징" onChange={event => update(item.id, "description", event.target.value)} /></label>
          {renderFocus?.(item)}
          <div className="outfit-field-grid">{field(item, "color", "색상", "예: 아이보리")}{field(item, "price", "표시 가격", "확인한 가격·통화 입력")}</div>
          <details className="outfit-product-links-editor"><summary>사진·출처·판매 링크</summary><div>
            <div className="outfit-product-photo-input">
              {onUploadImage && <label className="field"><span className="field-label">제품 사진 파일 첨부</span><input className="input-field" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void uploadImage(item, file); }} /></label>}
              <p className="outfit-hint">JPG·PNG·WebP, 최대 5MB. 첨부한 사진 파일은 즉시 저장됩니다. 링크를 사용할 때는 상품 페이지 대신 이미지 파일의 직접 주소를 넣어 주세요.</p>
              {item.imageUrl && <><div className="outfit-product-upload-preview">{image(item)}</div><button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => update(item.id, "imageUrl", "")}>제품 사진 제외</button></>}
              {item.imageUrl && failedImages.includes(item.imageUrl) && <p className="outfit-save-error" role="alert">이 주소에서 사진을 불러오지 못했습니다. 사진 파일을 직접 첨부해 주세요.</p>}
              {photoMessages[item.id] && <p role="status" className="outfit-hint">{photoMessages[item.id]}</p>}
            </div>
            {field(item, "imageUrl", "제품 사진 주소", "https://…", 2000)}
            {field(item, "sourceUrl", "확인 출처 링크", "https://…", 2000)}
            {field(item, "shopUrl", "판매·제휴 상품 링크", "https://…", 2000)}
            <div className="outfit-field-grid"><label className="field"><span className="field-label">광고·제휴 표시</span><select className="input-field" value={item.commerce} disabled={busy} onChange={event => update(item.id, "commerce", event.target.value)}>{Object.entries(OUTFIT_COMMERCE).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>{field(item, "advertiser", "광고주·제휴사명")}</div>
          </div></details>
          {item.status === "estimated" && <p className="outfit-hint">AI가 정리한 후보입니다. 실제 착용품인지 출처에서 확인해 주세요.</p>}
          {evidence(item)}
          <button type="button" className="btn btn-ghost btn-sm outfit-product-remove" disabled={busy} onClick={() => onChange(products.filter(product => product.id !== item.id))}><Icon name="trash" size={13} />이 제품 제외</button>
        </div>
      </details> : <article key={item.id} className="outfit-product-card" id={marker?.id} tabIndex={marker ? -1 : undefined}
        aria-label={`${item.category}: ${item.product || item.brand || "상품 정보"}`}
        onPointerEnter={marker ? event => {
          if (event.pointerType !== "touch") onPhotoHighlight?.("pointer", marker.id);
        } : undefined}
        onPointerLeave={marker ? () => onPhotoHighlight?.("pointer", null) : undefined}
        onFocus={marker ? () => onPhotoHighlight?.("focus", marker.id) : undefined}
        onBlur={marker ? event => {
          if (!event.currentTarget.contains(event.relatedTarget)) onPhotoHighlight?.("focus", null);
        } : undefined}>
        <div className="outfit-product-visual">{image(item)}<span className="outfit-product-category">{item.category}</span></div>
        <div className="outfit-product-content">
          <button type="button" className="outfit-product-wearer" onClick={() => onSelectWearer?.(item.wearerId || "unassigned")}>{wearerName(item)} · {item.wearerId ? item.wearerConfirmed ? "인물 연결 확인" : "인물 연결 미확인" : "인물 연결 필요"}</button>
          <div className="outfit-product-meta">
            {marker && <a href={`#${marker.id}-marker`} className="outfit-product-marker" aria-label={`사진에서 제품 ${marker.number} 위치 보기`}>{marker.number}</a>}
            <span className={`outfit-status is-${item.status}`}>{OUTFIT_STATUS[item.status]}</span>
            {item.commerce !== "none" && <span className="outfit-ad-label">{OUTFIT_COMMERCE[item.commerce]}</span>}
          </div>
          <p className="outfit-product-brand">{item.brand || "브랜드 확인 중"}</p>
          <h4>{item.product || `${item.category} 상품명 확인 중`}</h4>
          {item.description && <p className="outfit-product-description">{item.description}</p>}
          {(item.color || item.price) && <dl className="outfit-product-specs">{item.color && <div><dt>색상</dt><dd>{item.color}</dd></div>}{item.price && <div><dt>표시 가격</dt><dd>{item.price}</dd></div>}</dl>}
          {item.status === "estimated" && <p className="outfit-hint">AI 추정 · 실제 착용품 확인이 필요합니다.</p>}
          {item.status === "similar" && <p className="outfit-hint">실제 착용품과 분위기가 비슷한 상품입니다.</p>}
          {evidence(item)}
          {onRequestPhotos && needsMorePhotos(item) && <div className="outfit-photo-requests">
            <strong>{item.photoRequests!.split("\n")[0].includes("추가 사진") ? item.photoRequests!.split("\n")[0] : `${item.photoRequests!.split("\n")[0]} · 추가 사진이 필요합니다`}</strong>
            {item.photoRequests!.split("\n").slice(1).join("\n") || "제품이 더 선명하게 보이는 장면이 필요합니다."}
            <button type="button" className="btn btn-secondary btn-sm outfit-photo-request-action" onClick={() => onRequestPhotos(item)}><Icon name="plus" size={14} />사진 추가하기</button>
          </div>}
          <div className="outfit-product-actions">
            {item.shopUrl ? <a className="outfit-product-shop" href={item.shopUrl} target="_blank" rel={item.commerce === "none" ? "noopener noreferrer" : "sponsored noopener noreferrer"}>{item.status === "similar" ? "유사 상품 보기" : "상품 보기"}<Icon name="externalLink" size={13} /></a>
              : <a href={`https://search.shopping.naver.com/search/all?query=${encodeURIComponent([item.brand, item.product || `${artist} ${item.category}`].filter(Boolean).join(" "))}`} target="_blank" rel="noopener noreferrer">상품 검색<Icon name="externalLink" size={13} /></a>}
            {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">확인 출처<Icon name="externalLink" size={13} /></a>}
          </div>
          {item.commerce !== "none" && <p className="outfit-product-disclosure">{item.commerce === "affiliate" ? `${item.advertiser} 제휴 링크 · 구매 시 운영자에게 수수료가 지급될 수 있습니다.` : `${item.advertiser}의 대가를 제공받은 광고·협찬입니다.`}</p>}
        </div>
      </article>;
    })}</div>
  </section>;
}
