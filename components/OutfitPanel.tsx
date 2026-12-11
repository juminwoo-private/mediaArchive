"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSession } from "@/app/providers";
import { readOutfitDrafts, writeOutfitDrafts } from "@/lib/outfit-drafts";
import Image from "next/image";
import Icon from "@/components/Icon";
import OutfitProducts from "@/components/OutfitProducts";
import OutfitPeople from "@/components/OutfitPeople";
import OutfitProductFocus, { type OutfitReference } from "@/components/OutfitProductFocus";
import { formatDuration } from "@/lib/format-media";
import { MAX_OUTFITS, MAX_OUTFIT_PRODUCTS, OUTFIT_CATEGORIES, newOutfitProduct, outfitProducts, withOutfitProducts, parseOutfitFields, fillOutfitDraft, resetWearerEvidence, outfitPersonName, type OutfitPerson, type OutfitProduct, type Outfit, type OutfitFields, type OutfitCandidate, type OutfitItem, type OutfitSearchResult, type OutfitSuggestions } from "@/lib/outfits-shared";

const itemLabel = (item: OutfitItem) => item.origin === "related"
  ? (item.verified ? "같은 날 영상 · 출처 확인됨" : "같은 날 영상")
  : (item.verified ? "출처 문서 확인" : "인물·행사 확인 안 됨");

// "사진 저장 후 자동 입력"은 저장할 때마다 Gemini를 1~3회 쓰므로 기본으로 끄고, 켜고 끈 선택을 이 브라우저에 기억한다
const AUTO_FILL_KEY = "outfit-auto-fill";
const subscribeAutoFill = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener(AUTO_FILL_KEY, onChange);
  return () => { window.removeEventListener("storage", onChange); window.removeEventListener(AUTO_FILL_KEY, onChange); };
};
const readAutoFill = () => { try { return localStorage.getItem(AUTO_FILL_KEY) === "on"; } catch { return false; } };
const saveAutoFill = (on: boolean) => {
  try { localStorage.setItem(AUTO_FILL_KEY, on ? "on" : "off"); } catch { /* 저장소를 못 쓰면 이번 화면에서만 */ }
  window.dispatchEvent(new Event(AUTO_FILL_KEY));
};
const CACHED_NOTICE = "30분 안에 같은 사진을 같은 조건으로 분석한 결과를 다시 사용했습니다(추가 호출 없음).";

interface Props {
  mediaId: string;
  initialOutfits: Outfit[];
  artist: string;
  canEdit: boolean;
  aiConfigured: boolean;
  webConfigured: boolean;
  sourceConfigured?: boolean;
  getTime: () => number;
  onSeek: (time: number) => void;
  onChange?: (outfits: Outfit[]) => void;
}

export default function OutfitPanel({ mediaId, initialOutfits, artist, canEdit, aiConfigured, webConfigured, sourceConfigured = false, getTime, onSeek, onChange }: Props) {
  const session = useSession();
  const draftsRef = useRef<Record<string, OutfitFields>>({});
  const initialPhotoId = useRef(initialOutfits[0]?.id);
  const [outfits, setOutfits] = useState(initialOutfits);
  const onChangeRef = useRef(onChange);
  const skipFirstOnChangeRef = useRef(true);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (skipFirstOnChangeRef.current) {
      skipFirstOnChangeRef.current = false;
      return;
    }
    onChangeRef.current?.(outfits);
  }, [outfits]);
  const [selectedId, setSelectedId] = useState(initialOutfits[0]?.id ?? "");
  const [draft, setDraft] = useState<OutfitFields | null>(null);
  const [candidates, setCandidates] = useState<{ ticket: string; candidates: OutfitCandidate[] } | null>(null);
  const [pages, setPages] = useState<OutfitSearchResult[]>([]);
  const [items, setItems] = useState<OutfitItem[]>([]);
  const [targets, setTargets] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const autoFill = useSyncExternalStore(subscribeAutoFill, readAutoFill, () => false) && aiConfigured;
  const [wearerSelections, setWearerSelections] = useState<Record<string, string>>({});
  const [searchWarning, setSearchWarning] = useState("");
  // 보기 화면의 "사진 추가하기"로 편집을 열 때, 그 제품의 확대·보조 사진 영역을 펼쳐 둔다
  const [focusProductId, setFocusProductId] = useState("");
  const [hoveredProduct, setHoveredProduct] = useState<string | null>(null);
  const [focusedProduct, setFocusedProduct] = useState<string | null>(null);
  const selected = outfits.find(item => item.id === selectedId) ?? outfits[0];
  const people = (draft ?? selected)?.people ?? [];
  const requestedWearer = selected ? wearerSelections[selected.id] || "" : "";
  const selectedWearerId = requestedWearer === "unassigned" || people.some(person => person.id === requestedWearer) ? requestedWearer : "";
  const selectedPerson = people.find(person => person.id === selectedWearerId);
  const savedProducts = selected && !draft ? outfitProducts(selected) : [];
  const locatedProducts = savedProducts.filter(item => item.detailBounds);
  const productMarkers = locatedProducts.flatMap((item, index) => {
    if (!selected || !item.detailBounds || (people.length && !selectedWearerId)) return [];
    if (selectedWearerId === "unassigned" ? item.wearerId : selectedPerson && item.wearerId !== selectedPerson.id) return [];
    return [{
      productId: item.id,
      id: `outfit-${selected.id}-product-${item.id}`,
      number: String(index + 1).padStart(2, "0"),
      label: item.product || [item.brand, item.category].filter(Boolean).join(" "),
      bounds: item.detailBounds,
    }];
  });
  const photoMarkers = new Map(productMarkers.map(marker => [marker.productId, marker]));
  const base = `/api/media/${mediaId}/outfits`;

  const persistDrafts = () => {
    if (!session?.id || !canEdit) return;
    try { writeOutfitDrafts(localStorage, session.id, mediaId, draftsRef.current); }
    catch { setMessage("이 브라우저에 초안을 임시 저장하지 못했습니다. 사진을 바꾸기 전에 정보를 저장해 주세요."); }
  };
  const saveCurrentDraft = () => { if (selected && draft) { draftsRef.current[selected.id] = draft; persistDrafts(); } };
  const forgetDraft = (id: string) => { delete draftsRef.current[id]; persistDrafts(); };
  useEffect(() => {
    if (!session?.id || !canEdit) return;
    draftsRef.current = readOutfitDrafts(localStorage, session.id, mediaId);
    const first = initialPhotoId.current;
    if (first && draftsRef.current[first]) { const restored = draftsRef.current[first]; queueMicrotask(() => { setDraft(restored); setMessage("이 사진의 임시 저장된 편집 내용을 복구했습니다. 확인 후 저장하세요."); }); }
  }, [session?.id, mediaId, canEdit]);
  useEffect(() => {
    if (!session?.id || !canEdit || !draft || !selectedId) return;
    draftsRef.current[selectedId] = draft;
    try { writeOutfitDrafts(localStorage, session.id, mediaId, draftsRef.current); }
    catch { console.warn("착장 초안 임시 저장 실패: 편집한 정보를 직접 저장해 주세요."); }
  }, [draft, selectedId, session?.id, canEdit, mediaId]);

  async function request(url: string, method: string, body?: unknown) {
    const response = await fetch(url, { method, ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || "처리에 실패했습니다. 로그인 상태를 확인한 뒤 다시 시도해 주세요");
    return data;
  }

  const clearFound = () => { setPages([]); setItems([]); setTargets({}); };
  const selectWearer = (id: string) => { if (selected) setWearerSelections(current => ({ ...current, [selected.id]: id })); clearFound(); };
  const changePeople = (next: OutfitPerson[]) => {
    setDraft(current => {
      if (!current) return current;
      const products = outfitProducts(current).map(product => {
        if (!product.wearerId) return product;
        const before = current.people?.find(person => person.id === product.wearerId);
        const after = next.find(person => person.id === product.wearerId);
        if (!after) return { ...resetWearerEvidence(product), wearerId: "" };
        if (!before || before.name !== after.name || before.confirmed !== after.confirmed || JSON.stringify(before.bounds) !== JSON.stringify(after.bounds)) return resetWearerEvidence(product);
        return product;
      });
      return withOutfitProducts({ ...current, people: next }, products);
    });
    clearFound();
  };
  const analysisFields = (fields: OutfitFields) => ({ products: outfitProducts(fields), people: fields.people ?? [], wearerId: fields.people?.some(person => person.id === selectedPerson?.id) ? selectedPerson!.id : "" });

  async function inspectProduct(product: OutfitProduct, references: OutfitReference[]) {
    if (!selected || !draft) return;
    await run("제품 확대 사진 비교 중", async () => {
      const data: OutfitSuggestions = await request(`${base}/${selected.id}/analyze`, "POST", { action: "detail", ...analysisFields(draft), wearerId: product.wearerId || "", productId: product.id, references });
      const incoming = data.products?.find(item => item.id === product.id && (item.wearerId || "") === (product.wearerId || ""));
      if (incoming) setDraft(current => current ? withOutfitProducts({ ...current, searchQuery: current.searchQuery || data.searchQuery }, outfitProducts(current).map(item => item.id === product.id ? { ...item, ...incoming } : item)) : current);
      setPages(data.pages); setItems(data.items); setTargets({}); setSearchWarning(data.searchWarning ?? "");
      setMessage([...(data.cached ? [CACHED_NOTICE] : []), "제품 특징과 사진 판별 안내를 정리했습니다. 내용을 확인한 뒤 저장해 주세요.", ...data.notices].join("\n"));
    });
  }

  // 편집 중인 내용은 그대로 두고 지금 재생 위치를 보조 장면으로만 저장한다 (선택 사진을 바꾸거나 자동 분석하지 않음)
  async function addReferenceScene(): Promise<Outfit | null> {
    let saved: Outfit | null = null;
    await run("보조 장면 저장 중", async () => {
      const data = await request(base, "POST", { timeSec: getTime() });
      saved = data.outfit;
      setOutfits(list => [...list, data.outfit].sort((a, b) => a.timeSec - b.timeSec));
      setMessage(`${formatDuration(data.outfit.timeSec)} 장면을 보조 사진으로 추가했습니다. 이 사진에서도 제품 영역을 지정해 주세요.`);
    });
    return saved;
  }

  const openPhotoRequest = (product: OutfitProduct) => {
    if (!selected) return;
    setDraft(draftsRef.current[selected.id] ?? withOutfitProducts(selected, outfitProducts(selected))); clearFound(); setFocusProductId(product.id);
  };

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label); setMessage("");
    try { await work(); } catch (error) { setMessage(error instanceof Error ? error.message : "처리하지 못했습니다"); }
    finally { setBusy(""); }
  }

  async function saveInfo() {
    if (!draft || !selected || busy) return;
    setBusy("정보 저장 중"); setMessage(""); setSaveError("");
    try {
      const fields = parseOutfitFields(withOutfitProducts(draft, outfitProducts(draft)));
      const data = await request(`${base}/${selected.id}`, "PATCH", fields);
      setOutfits(list => list.map(item => item.id === selected.id ? data.outfit : item));
      forgetDraft(selected.id); setDraft(null); clearFound(); setMessage("착장 정보를 저장했습니다.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "저장하지 못했습니다. 다시 시도해 주세요.");
    } finally { setBusy(""); }
  }

  async function uploadProductImage(product: OutfitProduct, file: File): Promise<string> {
    if (!selected) throw new Error("착장 사진을 먼저 선택해 주세요.");
    setBusy("제품 사진 첨부 중");
    try {
      const body = new FormData(); body.set("image", file);
      const response = await fetch(`${base}/${selected.id}/products/${product.id}/image`, { method: "POST", body });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.imageUrl) throw new Error(data?.error || "사진을 첨부하지 못했습니다. 다시 시도해 주세요.");
      return data.imageUrl;
    } finally { setBusy(""); }
  }

  async function capture(body: unknown) {
    saveCurrentDraft();
    await run("사진 저장 중", async () => {
      const data = await request(base, "POST", body);
      setOutfits(list => [...list, data.outfit].sort((a, b) => a.timeSec - b.timeSec));
      setSelectedId(data.outfit.id); setDraft(data.outfit); setCandidates(null); clearFound();
      setMessage("사진을 저장했습니다. 설명과 상품 정보를 확인해 주세요.");
      if (autoFill) {
        setBusy("착장 정보 자동 입력 중");
        try { await fillInfo(data.outfit); }
        catch (error) { setMessage(`사진은 저장했습니다. 자동 입력은 완료하지 못했습니다. ${error instanceof Error ? error.message : "다시 시도해 주세요."}`); }
      }
    });
  }

  async function fillInfo(outfit: Outfit, fields: OutfitFields = outfit) {
    const includeDescription = !fields.description.trim() || !fields.searchQuery.trim() || !fields.products?.length || fields.products.some(item => !item.brand || !item.product);
    // 채울 항목이 없으면 외부 API를 부르지 않는다
    if (!includeDescription) {
      setDraft({ ...fields }); clearFound();
      setMessage("설명·검색어와 모든 제품의 브랜드·상품명이 이미 입력되어 있어 새로 찾지 않았습니다.");
      return;
    }
    const data: OutfitSuggestions = await request(`${base}/${outfit.id}/analyze`, "POST", { action: "auto", includeDescription, ...analysisFields(fields) });
    setDraft(fillOutfitDraft(fields, data)); setPages(data.pages); setItems(data.items); setTargets({}); setSearchWarning(data.searchWarning ?? "");
    const notice = data.brand || data.product
      ? "출처 문서에서 확인한 브랜드·상품명을 채웠습니다. 출처를 열어 같은 옷인지 확인한 뒤 저장해 주세요."
      : data.description || data.searchQuery || data.items.length || data.pages.length
        ? `설명·검색어와 ${data.products?.length ?? 0}개 품목을 정리했습니다.${data.items.length ? " 아래 후보를 제품별로 등록할 수 있습니다." : ""} 내용을 확인한 뒤 저장해 주세요.`
        : "자동으로 채울 정보를 찾지 못했습니다. 직접 입력하거나 다시 시도해 주세요.";
    setMessage([...(data.cached ? [CACHED_NOTICE] : []), notice, ...data.notices].join("\n"));
  }

  const pickItem = (item: OutfitItem, targetId: string) => {
    if (!draft) return;
    const products = outfitProducts(draft);
    const category = OUTFIT_CATEGORIES.includes(item.category as OutfitProduct["category"]) ? item.category as OutfitProduct["category"] : "기타";
    const match = targetId ? products.findIndex(product => product.id === targetId) : -1;
    const wearerId = match >= 0 ? products[match].wearerId || "" : item.wearerId || selectedPerson?.id || "";
    if (item.wearerId && item.wearerId !== wearerId) { setMessage("후보와 같은 착용 인물의 제품을 선택해 주세요."); return; }
    if (products.some(product => product.id !== targetId && (product.wearerId || "") === wearerId && product.brand === item.brand && product.product === item.product)) { setMessage("이 인물에게 이미 등록한 제품입니다."); return; }
    if (targetId && (match < 0 || products[match].category !== category)) { setMessage("같은 종류의 제품을 선택해 주세요."); return; }
    if (match < 0 && products.length >= MAX_OUTFIT_PRODUCTS) { setMessage(`제품은 ${MAX_OUTFIT_PRODUCTS}개까지 등록할 수 있습니다.`); return; }
    const product: OutfitProduct = { ...(match >= 0 ? products[match] : newOutfitProduct(category)), brand: item.brand, product: item.product, price: item.price ?? "",
      imageUrl: match >= 0 ? products[match].imageUrl : "", sourceUrl: item.sourceUrl, evidence: item.evidence ?? "", sourceTitle: item.sourceTitle, status: "estimated", wearerId, wearerConfirmed: false };
    setDraft(withOutfitProducts(draft, match >= 0 ? products.map((entry, index) => index === match ? product : entry) : [...products, product]));
    setMessage(`${item.product || item.brand} 제품 정보를 추가했습니다. 확인한 뒤 저장해 주세요.`);
  };

  const update = <K extends keyof OutfitFields>(key: K, value: OutfitFields[K]) => setDraft(current => current ? { ...current, [key]: value } : current);
  const itemTarget = (item: OutfitItem, index: number) => targets[index] ?? (draft && outfitProducts(draft).some(product => product.id === item.garmentId && product.category === item.category) ? item.garmentId! : "");
  if (!canEdit && !outfits.length) return null;
  const query = draft?.searchQuery || selected?.searchQuery || [artist, draft?.brand || selected?.brand, draft?.product || selected?.product, "무대 의상"].filter(Boolean).join(" ");

  return (
    <details id="outfit-panel" className="outfit-panel" open={initialOutfits.length > 0 || undefined}>
      <summary className="outfit-heading">
        <span><Icon name="image" size={19} /><strong>무대 착장</strong><span className="outfit-count">{outfits.length}장</span></span>
        <Icon name="chevronDown" size={17} />
      </summary>
      <div className="outfit-body">
        <div className="outfit-intro">
          <div><p className="outfit-eyebrow">STYLE NOTES</p><h2>{artist ? `${artist}의 무대 스타일` : "이 장면의 스타일"}</h2><p>한 장면의 착장을 제품별로 살펴보세요.</p></div>
          {canEdit && <div className="outfit-actions">
            <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy) || outfits.length >= MAX_OUTFITS} onClick={() => capture({ timeSec: getTime() })}><Icon name="plus" size={15} />현재 장면 저장</button>
            <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(busy) || outfits.length >= MAX_OUTFITS} onClick={() => { saveCurrentDraft(); void run("사진 후보 추출 중", async () => { setCandidates(await request(`${base}/candidates`, "POST")); setDraft(null); clearFound(); }); }}>사진 후보 자동 추출</button>
          </div>}
        </div>

        {canEdit && <div className="outfit-auto-fill">
          <label><input type="checkbox" checked={autoFill} disabled={Boolean(busy) || !aiConfigured} onChange={event => saveAutoFill(event.target.checked)} />사진 저장 후 착장 정보 자동 입력</label>
          <p className="outfit-hint">{aiConfigured ? "켜 두면 사진을 저장할 때마다 사진 한 장과 영상 제목·인물·날짜를 Google에 보내(Gemini 1~3회) 설명·검색어를 만듭니다. 브랜드·상품명은 검색한 문서에 근거 문장이 있을 때만 채웁니다. 기존에 입력한 정보는 유지하며, 이 선택은 이 브라우저에 기억됩니다." : "Gemini 연결 후 자동 입력을 사용할 수 있습니다. 이미지 출처 검색은 편집 화면의 버튼으로 이용합니다."}</p>
        </div>}

        <p className="outfit-message" role="status" aria-live="polite">{busy || message}</p>

        {candidates && <section className="outfit-candidates" aria-label="착장 사진 후보">
          <div className="outfit-section-label"><strong>사진을 골라 주세요</strong><button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => setCandidates(null)}>닫기</button></div>
          <p>영상의 앞·중간·뒤에서 추출했습니다. 의상이 잘 보이는 사진을 선택하세요.</p>
          <div className="outfit-candidate-grid">{candidates.candidates.map((frame, index) => <button key={index} type="button" className="outfit-candidate" disabled={Boolean(busy)} onClick={() => capture({ ticket: candidates.ticket, index })}>
            <Image src={frame.imageUrl} alt={`${formatDuration(frame.timeSec)} 착장 후보`} width={480} height={320} unoptimized />
            <span>{formatDuration(frame.timeSec)} · 이 사진 저장</span>
          </button>)}</div>
        </section>}

        {!outfits.length && !candidates && <div className="outfit-empty"><Icon name="image" size={30} /><h3>마음에 드는 착장을 남겨 보세요</h3><p>영상을 멈추고 현재 장면을 저장하거나, 자동 추출한 사진에서 골라 보세요.</p></div>}

        {outfits.length > 1 && <div className="outfit-strip" aria-label="저장한 착장 사진">{outfits.map(item => <button key={item.id} type="button" className={`outfit-strip-item${selected?.id === item.id ? " is-selected" : ""}`} aria-pressed={selected?.id === item.id} disabled={Boolean(busy)} onClick={() => { saveCurrentDraft(); setSelectedId(item.id); setDraft(draftsRef.current[item.id] ?? null); clearFound(); setMessage(draftsRef.current[item.id] ? "이 사진의 편집 초안을 복구했습니다." : ""); }}>
          <Image src={`${base}/${item.id}`} alt={`${formatDuration(item.timeSec)} 착장 선택`} width={160} height={120} unoptimized /><span>{formatDuration(item.timeSec)}</span>
        </button>)}</div>}

        {selected && <div className="outfit-detail">
          <div className="outfit-photo">
            <OutfitPeople key={selected.id} src={`${base}/${selected.id}`} alt={selected.description || `${artist || "무대"} 착장 사진`} people={people} selectedId={selectedWearerId} busy={Boolean(busy)} onSelect={selectWearer} onChange={draft ? changePeople : undefined}
              productMarkers={productMarkers} activeProduct={hoveredProduct ?? focusedProduct ?? undefined} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSeek(selected.timeSec)}><Icon name="play" size={14} />{formatDuration(selected.timeSec)} 장면으로 이동</button>
          </div>
          <div className="outfit-info">
            {draft ? <form className="outfit-form" noValidate onChange={() => setSaveError("")} onSubmit={event => { event.preventDefault(); void saveInfo(); }}>
              <div className="outfit-section-label"><h3>착장 정보 편집</h3><button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => { saveCurrentDraft(); setDraft(null); }}>편집 닫기</button><button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => { if (window.confirm("이 사진의 저장하지 않은 초안을 버릴까요?")) { forgetDraft(selected.id); setDraft(null); } }}>초안 버리기</button></div>
              <p className="field-hint">사진별 초안을 이 기기에 임시 저장합니다. 다른 사진으로 이동하거나 새 장면을 추가해도 복구할 수 있습니다.</p>
              <div className="outfit-actions">
                <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(busy) || !aiConfigured || (people.length > 0 && !selectedPerson)} onClick={() => run("착장 정보 자동 입력 중", () => fillInfo(selected, draft))}>{selectedPerson ? `${outfitPersonName(selectedPerson)} 의상 분석` : "빈 항목 자동 입력"}</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy) || !aiConfigured || (people.length > 0 && !selectedPerson)} onClick={() => run("AI 분석 중", async () => { const data = await request(`${base}/${selected.id}/analyze`, "POST", { action: "description", ...analysisFields(draft) }); setDraft(current => current ? fillOutfitDraft({ ...current, description: "", searchQuery: "" }, data) : current); setMessage("설명·검색어를 새로 만들었습니다. 내용을 확인한 뒤 저장해 주세요."); })}>AI 다시 분석</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy) || !webConfigured || (people.length > 0 && !selectedPerson)} onClick={() => run("유사 이미지 검색 중", async () => { const data = await request(`${base}/${selected.id}/analyze`, "POST", { action: "search", ...analysisFields(draft) }); setPages(data.pages); setMessage(data.pages.length ? "웹 검색 후보입니다. 같은 착용 제품인지 출처에서 확인해 주세요." : "같은 이미지가 있는 페이지를 찾지 못했습니다. 검색어로 찾아보세요."); })}>이미지로 출처 검색</button>
              </div>
              <p className="outfit-hint">AI·이미지 검색을 누르면 선택한 사진을 Google에 전송합니다.{!aiConfigured && " AI 설명은 Gemini 연결 후 이용할 수 있습니다."}{!webConfigured && " 이미지 검색은 Google Vision 연결 후 이용할 수 있습니다."}</p>
              {searchWarning ? <p className="outfit-photo-requests" role="alert"><strong>Google 검색 사용 못 함</strong>{searchWarning}{/결제/.test(searchWarning) && "\nGemini 앱 구독(Gemini Pro)과 API 결제는 별개입니다. Google AI Studio에서 이 API 키의 프로젝트에 결제 계정을 연결해야 Google 검색으로 브랜드 출처를 찾을 수 있습니다."}</p>
                : !sourceConfigured && <p className="outfit-photo-requests"><strong>브랜드·상품 출처 검색 미연결</strong>현재 연결로는 사진 특징과 추가 사진 안내를 만들 수 있습니다. 실제 상품을 자동으로 찾으려면 네이버 또는 Google 검색 연동이 필요합니다.</p>}
              {people.length > 0 && <p className="outfit-hint">{selectedPerson ? `${outfitPersonName(selectedPerson)}의 지정 영역만 분석합니다. 이름 미확인 상태에서는 브랜드 출처를 자동 연결하지 않습니다.` : "분석할 인물 태그를 먼저 선택해 주세요."}</p>}
              {items.length > 0 && <ul className="outfit-item-candidates" aria-label="브랜드·상품 후보">{items.map((item, index) => <li key={`${item.origin}-${index}`}>
                {item.imageUrl && <Image src={item.imageUrl} alt="같은 날 영상의 착장 사진" width={144} height={108} unoptimized />}
                <div>
                  <strong>{[item.category, item.brand, item.product].filter(Boolean).join(" · ")}</strong>
                  {item.wearerName && <span>착용 인물: {item.wearerName}</span>}
                  <span className={`outfit-status${item.verified ? " is-confirmed" : ""}`}>{itemLabel(item)}</span>
                  {item.origin === "related" && <span>같은 날 영상: {item.sourceTitle}</span>}
                  {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.origin === "web" && item.sourceTitle ? item.sourceTitle : "출처 열기"}<Icon name="externalLink" size={12} /></a>}
                  {item.evidence && <blockquote className="outfit-evidence">{item.evidence}</blockquote>}
                  {item.verificationReason && <span>{item.verificationReason}</span>}
                  <label className="outfit-candidate-target"><span>등록할 제품</span><select className="input-field" value={itemTarget(item, index)} disabled={Boolean(busy)} onChange={event => setTargets(current => ({ ...current, [index]: event.target.value }))}>
                    <option value="">새 제품으로 추가</option>{outfitProducts(draft).filter(product => product.category === item.category && (!item.wearerId || product.wearerId === item.wearerId)).map(product => <option key={product.id} value={product.id}>{people.find(person => person.id === product.wearerId)?.name || people.find(person => person.id === product.wearerId)?.label || "미지정"} · {product.category} · {product.product || product.description || "이름 미입력"}</option>)}
                  </select></label>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => pickItem(item, itemTarget(item, index))}>선택 제품에 등록</button>
              </li>)}</ul>}
              {pages.length > 0 && <ul className="outfit-search-results">{pages.map(page => <li key={page.url}><a href={page.url} target="_blank" rel="noopener noreferrer">{page.title || "검색 출처 열기"}<Icon name="externalLink" size={13} /></a><button type="button" className="btn btn-ghost btn-sm" onClick={() => update("sourceUrl", page.url)}>출처로 입력</button></li>)}</ul>}
              <label className="field"><span className="field-label">착장 설명</span><textarea className="input-field" rows={3} maxLength={1500} value={draft.description} disabled={Boolean(busy)} onChange={event => update("description", event.target.value)} placeholder="보이는 의상의 색상·형태·특징" /></label>
              <label className="field"><span className="field-label">상품 검색어</span><input className="input-field" maxLength={200} value={draft.searchQuery} disabled={Boolean(busy)} onChange={event => update("searchQuery", event.target.value)} placeholder="예: 블랙 크롭 재킷 실버 장식" /></label>
              <OutfitProducts products={outfitProducts(draft)} artist={artist} people={people} selectedWearerId={selectedWearerId} onSelectWearer={selectWearer} busy={Boolean(busy)} onUploadImage={uploadProductImage} focusId={focusProductId} onChange={products => setDraft(current => current ? withOutfitProducts(current, products) : current)} renderFocus={product => <OutfitProductFocus key={`${product.id}-${product.wearerId || ""}`} product={product} src={`${base}/${selected.id}`} base={base} outfitId={selected.id} outfits={outfits} allowed={people.find(person => person.id === product.wearerId)?.bounds} busy={Boolean(busy)} enabled={aiConfigured && (!people.length || people.some(person => person.id === product.wearerId))} initiallyOpen={product.id === focusProductId} canAddScene={outfits.length < MAX_OUTFITS} onAddScene={addReferenceScene} onChange={bounds => {
                setDraft(current => current ? withOutfitProducts(current, outfitProducts(current).map(item => item.id === product.id ? { ...item, detailBounds: bounds, photoRequests: "", evidence: "", sourceTitle: "", status: item.status === "confirmed" ? "estimated" : item.status } : item)) : current);
                clearFound();
              }} onAnalyze={references => inspectProduct(product, references)} />} />
              <p className="outfit-hint">제품마다 브랜드·상품명·확인 상태·출처·판매 링크를 등록할 수 있습니다. 출처 확인됨은 브랜드·상품명·출처가 모두 필요합니다.</p>
              {saveError && <p className="outfit-save-error" role="alert">저장하지 못했습니다. {saveError} 입력한 내용은 유지됩니다.</p>}
              {busy === "정보 저장 중" && <p role="status">착장 정보를 저장하고 있습니다.</p>}
              <button type="submit" className="btn btn-primary" disabled={Boolean(busy)}>{busy === "정보 저장 중" ? "저장 중…" : "착장 정보 저장"}</button>
            </form> : <>
              <p className="outfit-description">{selected.description || "의상 설명과 확인된 상품 정보를 추가해 보세요."}</p>
              <OutfitProducts products={savedProducts} artist={artist} people={people} selectedWearerId={selectedWearerId} onSelectWearer={selectWearer} onRequestPhotos={canEdit && !busy ? openPhotoRequest : undefined}
                photoMarkers={photoMarkers} onPhotoHighlight={(kind, id) => {
                  if (kind === "pointer") setHoveredProduct(id);
                  else setFocusedProduct(id);
                }} />
              <div className="outfit-actions">
                {canEdit && <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy)} onClick={() => { setDraft(draftsRef.current[selected.id] ?? withOutfitProducts(selected, outfitProducts(selected))); clearFound(); setFocusProductId(""); }}><Icon name="pencil" size={14} />정보 편집</button>}
                {canEdit && aiConfigured && <button type="button" className="btn btn-secondary btn-sm" disabled={Boolean(busy) || (people.length > 0 && !selectedPerson)} onClick={() => run("착장 정보 자동 입력 중", () => fillInfo(selected))}>{selectedPerson ? `${outfitPersonName(selectedPerson)} 의상 분석` : "자동 정보 입력"}</button>}
              </div>
              {canEdit && <button type="button" className="btn btn-ghost btn-sm outfit-delete" disabled={Boolean(busy)} onClick={() => { if (!window.confirm("이 착장 사진과 정보를 삭제할까요?")) return; run("사진 삭제 중", async () => { await request(`${base}/${selected.id}`, "DELETE"); setOutfits(list => list.filter(item => item.id !== selected.id)); setSelectedId(""); clearFound(); setMessage("착장 사진을 삭제했습니다."); }); }}><Icon name="trash" size={13} />사진 삭제</button>}
            </>}
            <div className="outfit-search-links"><span>상품 더 찾아보기</span><a href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`} target="_blank" rel="noopener noreferrer">Google 이미지 <Icon name="externalLink" size={12} /></a><a href={`https://search.shopping.naver.com/search/all?query=${encodeURIComponent(query)}`} target="_blank" rel="noopener noreferrer">네이버 쇼핑 <Icon name="externalLink" size={12} /></a></div>
          </div>
        </div>}
      </div>
    </details>
  );
}
