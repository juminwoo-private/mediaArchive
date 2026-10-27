export const MAX_OUTFITS = 12;
export const OUTFIT_STATUS = { unknown: "브랜드 미확인", estimated: "AI 추정", similar: "유사 상품", confirmed: "출처 확인됨" } as const;
export const OUTFIT_COMMERCE = { none: "일반 정보", affiliate: "제휴 링크", sponsored: "유료 광고·협찬" } as const;
export const OUTFIT_CATEGORIES = ["상의", "하의", "원피스", "아우터", "신발", "가방", "주얼리", "모자", "벨트", "액세서리", "기타"] as const;
export const MAX_OUTFIT_PRODUCTS = 12;
export const MAX_OUTFIT_PEOPLE = 8;
export interface OutfitBounds { x: number; y: number; width: number; height: number; }
export function parseOutfitBounds(value: unknown): OutfitBounds {
  const b = value as OutfitBounds | null;
  if (!b || ![b.x, b.y, b.width, b.height].every(v => typeof v === "number" && Number.isFinite(v)) || b.x < 0 || b.y < 0 || b.width < .02 || b.height < .02 || b.x + b.width > 1.000001 || b.y + b.height > 1.000001) throw new Error("확대 영역은 사진 안에서 지정해 주세요");
  return { x: b.x, y: b.y, width: b.width, height: b.height };
}
export const outfitBoundsWithin = (inner: OutfitBounds, outer: OutfitBounds) => inner.x >= outer.x - .000001 && inner.y >= outer.y - .000001 && inner.x + inner.width <= outer.x + outer.width + .000001 && inner.y + inner.height <= outer.y + outer.height + .000001;
export interface OutfitPerson { id: string; label: string; name: string; confirmed: boolean; bounds: OutfitBounds; }
export const outfitPersonName = (person: OutfitPerson) => person.name || person.label;
export function newOutfitPerson(index: number, bounds: OutfitBounds = { x: .1, y: .1, width: .3, height: .8 }): OutfitPerson {
  return { id: crypto.randomUUID(), label: `인물 ${String.fromCharCode(65 + index)}`, name: "", confirmed: false, bounds };
}
export function parseOutfitPeople(value: unknown): OutfitPerson[] {
  if (!Array.isArray(value) || value.length > MAX_OUTFIT_PEOPLE) throw new Error(`인물 태그는 ${MAX_OUTFIT_PEOPLE}명까지 등록할 수 있습니다`);
  const ids = new Set<string>();
  return value.map(raw => {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !/^[\w-]{1,80}$/.test(raw.id) || ids.has(raw.id)) throw new Error("인물 태그 ID를 확인해 주세요");
    ids.add(raw.id);
    if (typeof raw.label !== "string" || !raw.label.trim() || raw.label.length > 40 || typeof raw.name !== "string" || raw.name.length > 80 || typeof raw.confirmed !== "boolean") throw new Error("인물 태그 이름을 확인해 주세요");
    const b = raw.bounds;
    if (!b || ![b.x, b.y, b.width, b.height].every(v => typeof v === "number" && Number.isFinite(v)) || b.x < 0 || b.y < 0 || b.width < .02 || b.height < .02 || b.x + b.width > 1.000001 || b.y + b.height > 1.000001) throw new Error("인물 영역은 사진 안에서 지정해 주세요");
    if (raw.confirmed && !raw.name.trim()) throw new Error("인물 이름을 입력한 뒤 확인해 주세요");
    return { id: raw.id, label: raw.label.trim(), name: raw.name.trim(), confirmed: raw.confirmed, bounds: { x: b.x, y: b.y, width: b.width, height: b.height } };
  });
}
/** 착용자나 영역이 달라지면 이전 인물에 대한 상품 근거를 재사용하지 않는다. */
export function resetWearerEvidence(product: OutfitProduct): OutfitProduct {
  return { ...product, evidence: "", sourceTitle: "", detailBounds: undefined, photoRequests: "", wearerConfirmed: false, status: product.status === "confirmed" ? "estimated" : product.status };
}
export interface OutfitProduct {
  id: string;
  category: typeof OUTFIT_CATEGORIES[number];
  description: string;
  brand: string;
  product: string;
  color: string;
  price: string;
  imageUrl: string;
  sourceUrl: string;
  shopUrl: string;
  status: keyof typeof OUTFIT_STATUS;
  commerce: keyof typeof OUTFIT_COMMERCE;
  advertiser: string;
  evidence?: string;
  sourceTitle?: string;
  wearerId?: string;
  wearerConfirmed?: boolean;
  /** 전체 사진 기준 제품 확대 영역. 원본 영상에서 먼저 자른 뒤 축소한다. */
  detailBounds?: OutfitBounds;
  /** 사진에서 부족한 정보와 추가 촬영 안내. 상품 확인 근거와 구분한다. */
  photoRequests?: string;
}
/** 정밀 분석이 사진 부족으로 판단했는지 (photoRequests 첫 줄이 판별 결과) */
export const needsMorePhotos = (product: OutfitProduct) => Boolean(product.photoRequests?.trim()) && !product.photoRequests!.startsWith("판별 가능");

export function newOutfitProduct(category: OutfitProduct["category"] = "상의"): OutfitProduct {
  return { id: crypto.randomUUID(), category, description: "", brand: "", product: "", color: "", price: "", imageUrl: "", sourceUrl: "", shopUrl: "", status: "unknown", commerce: "none", advertiser: "" };
}

export interface OutfitFields {
  description: string;
  searchQuery: string;
  brand: string;
  product: string;
  sourceUrl: string;
  shopUrl: string;
  status: keyof typeof OUTFIT_STATUS;
  commerce: keyof typeof OUTFIT_COMMERCE;
  advertiser: string;
  products?: OutfitProduct[];
  people?: OutfitPerson[];
}
export interface Outfit extends OutfitFields { id: string; timeSec: number; }
export interface OutfitCandidate { timeSec: number; imageUrl: string; }
export interface OutfitSearchResult { title: string; url: string; }
/**
 * 착용품 후보. origin "web" = 웹 문서에서 근거 문장을 찾은 것 (verified = 문장에 브랜드 + 문서에 인물·행사(날짜)까지 확인),
 * "related" = 같은 인물·같은 날 다른 영상에 입력해 둔 착장 (imageUrl로 사진을 비교, verified = 그 착장이 출처 확인됨)
 */
export interface OutfitItem { origin: "web" | "related"; category: string; brand: string; product: string; price?: string; sourceUrl: string; sourceTitle: string; verified: boolean; imageUrl?: string; evidence?: string; verificationReason?: string; garmentId?: string; wearerId?: string; wearerName?: string; }
export interface OutfitSuggestions {
  description: string;
  searchQuery: string;
  /** 확인된 후보가 있을 때만 채운다 (근거 없으면 빈 값) */
  brand: string;
  product: string;
  sourceUrl: string;
  items: OutfitItem[];
  pages: OutfitSearchResult[];
  notices: string[];
  products?: OutfitProduct[];
  /** Google 검색이 거절·실패해 검색 없이 분석했을 때의 안내 (편집 화면에 눈에 띄게 표시) */
  searchWarning?: string;
  /** 30분 안에 같은 사진·같은 입력으로 분석한 결과를 외부 호출 없이 다시 쓴 경우 */
  cached?: boolean;
}
export const EMPTY_OUTFIT: OutfitFields = { description: "", searchQuery: "", brand: "", product: "", sourceUrl: "", shopUrl: "", status: "unknown", commerce: "none", advertiser: "" };
export const emptySuggestions = (): OutfitSuggestions => ({ description: "", searchQuery: "", brand: "", product: "", sourceUrl: "", items: [], pages: [], notices: [], products: [] });

/** 기존 단일 상품은 편집·표시할 때 카드 한 장으로 이어받는다. */
export function outfitProducts(fields: OutfitFields): OutfitProduct[] {
  if (fields.products?.length) return fields.products;
  if (!fields.brand && !fields.product && !fields.shopUrl) return [];
  return [{ ...newOutfitProduct("기타"), id: "legacy-product", brand: fields.brand, product: fields.product, sourceUrl: fields.sourceUrl,
    shopUrl: fields.shopUrl, status: fields.status, commerce: fields.commerce, advertiser: fields.advertiser }];
}

/** 대표 필드는 구형 클라이언트·같은 날 영상 검색과 호환되도록 첫 제품을 따른다. */
export function withOutfitProducts(fields: OutfitFields, products: OutfitProduct[]): OutfitFields {
  const first = products[0];
  return { ...fields, products, brand: first?.brand ?? "", product: first?.product ?? "", sourceUrl: first?.sourceUrl ?? "",
    shopUrl: first?.shopUrl ?? "", status: first?.status ?? "unknown", commerce: first?.commerce ?? "none", advertiser: first?.advertiser ?? "" };
}

/** 빈 항목만 채운다. 출처가 확인된 브랜드·상품이 들어오면 AI 추정으로 표시한다 (확인은 사용자가) */
export function fillOutfitDraft(fields: OutfitFields, suggestions: OutfitSuggestions): OutfitFields {
  if (suggestions.products?.length) {
    const products = outfitProducts(fields).map(saved => {
      const incoming = suggestions.products!.find(item => item.id === saved.id && item.category === saved.category);
      if (!incoming || (saved.wearerId || "") !== (incoming.wearerId || "") || saved.status === "confirmed" || saved.status === "similar") return saved;
      const sameIdentity = (!saved.brand || saved.brand === incoming.brand) && (!saved.sourceUrl || saved.sourceUrl === incoming.sourceUrl)
        && (!saved.brand || !saved.product || saved.product === incoming.product);
      const details = sameIdentity && incoming.evidence ? {
        brand: saved.brand || incoming.brand, product: incoming.product, sourceUrl: saved.sourceUrl || incoming.sourceUrl,
        price: saved.price || incoming.price, evidence: incoming.evidence, sourceTitle: incoming.sourceTitle, status: "estimated" as const,
      } : {};
      return { ...saved, description: saved.description || incoming.description, color: saved.color || incoming.color,
        product: saved.product || incoming.product, ...details };
    });
    const added = suggestions.products.filter(item => !products.some(saved => saved.id === item.id) && (!item.wearerId || fields.people?.some(person => person.id === item.wearerId)));
    return withOutfitProducts({ ...fields, description: fields.description.trim() ? fields.description : suggestions.description,
      searchQuery: fields.searchQuery.trim() ? fields.searchQuery : suggestions.searchQuery }, [...products, ...added].slice(0, MAX_OUTFIT_PRODUCTS));
  }
  const estimated = (!fields.brand.trim() && suggestions.brand) || (!fields.product.trim() && suggestions.product);
  const existing = outfitProducts(fields);
  return { ...fields, description: fields.description.trim() ? fields.description : suggestions.description,
    searchQuery: fields.searchQuery.trim() ? fields.searchQuery : suggestions.searchQuery,
    brand: fields.brand.trim() ? fields.brand : suggestions.brand,
    product: fields.product.trim() ? fields.product : suggestions.product,
    sourceUrl: fields.sourceUrl.trim() ? fields.sourceUrl : suggestions.sourceUrl,
    status: estimated ? "estimated" : fields.status,
    ...(fields.products !== undefined ? { products: existing } : {}) };
}

export function parseOutfitProducts(value: unknown): OutfitProduct[] {
  if (!Array.isArray(value) || value.length > MAX_OUTFIT_PRODUCTS) throw new Error(`착용 제품은 ${MAX_OUTFIT_PRODUCTS}개까지 등록할 수 있습니다`);
  const ids = new Set<string>();
  return value.map((item, index) => {
    try {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("제품 정보를 확인해 주세요");
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== "string" || !/^[\w-]{1,80}$/.test(raw.id) || ids.has(raw.id)) throw new Error("제품 ID를 확인해 주세요");
    ids.add(raw.id);
    if (!OUTFIT_CATEGORIES.includes(raw.category as OutfitProduct["category"])) throw new Error("제품 종류를 선택해 주세요");
    const fields = parseOutfitFields({ ...EMPTY_OUTFIT, ...raw, searchQuery: "", products: undefined });
    const details: Record<string, string> = {};
    for (const key of ["color", "price", "imageUrl"] as const) {
      if (typeof raw[key] !== "string" || raw[key].length > (key === "imageUrl" ? 2000 : 200)) throw new Error("제품 상세 정보를 확인해 주세요");
      details[key] = raw[key].trim();
    }
    details.imageUrl = normalizeOutfitImageUrl(details.imageUrl);
    if (details.imageUrl && !safeOutfitUrl(details.imageUrl) && !isUploadedProductImageUrl(details.imageUrl)) throw new Error("제품 사진은 이미지의 http·https 주소를 입력하거나 사진 파일을 첨부해 주세요");
    if (raw.wearerId !== undefined && (typeof raw.wearerId !== "string" || (raw.wearerId && !/^[\w-]{1,80}$/.test(raw.wearerId)))) throw new Error("착용 인물을 확인해 주세요");
    if (raw.wearerConfirmed !== undefined && typeof raw.wearerConfirmed !== "boolean") throw new Error("인물 연결 확인 상태를 확인해 주세요");
    if (raw.wearerConfirmed && !raw.wearerId) throw new Error("착용 인물을 선택한 뒤 연결을 확인해 주세요");
    for (const key of ["evidence", "sourceTitle", "photoRequests"] as const) {
      if (raw[key] !== undefined && (typeof raw[key] !== "string" || raw[key].length > (key === "evidence" ? 800 : key === "photoRequests" ? 1500 : 160))) throw new Error("제품 분석 정보를 확인해 주세요");
      if (typeof raw[key] === "string") details[key] = raw[key].trim();
    }
    return { id: raw.id, category: raw.category as OutfitProduct["category"], description: fields.description, brand: fields.brand, product: fields.product,
      color: details.color, price: details.price, imageUrl: details.imageUrl, sourceUrl: fields.sourceUrl, shopUrl: fields.shopUrl,
      status: fields.status, commerce: fields.commerce, advertiser: fields.advertiser,
      ...(details.evidence ? { evidence: details.evidence } : {}), ...(details.sourceTitle ? { sourceTitle: details.sourceTitle } : {}),
      ...(raw.wearerId ? { wearerId: raw.wearerId } : {}), ...(raw.wearerConfirmed !== undefined ? { wearerConfirmed: raw.wearerConfirmed } : {}),
      ...(raw.detailBounds !== undefined ? { detailBounds: parseOutfitBounds(raw.detailBounds) } : {}), ...(details.photoRequests ? { photoRequests: details.photoRequests } : {}) };
    } catch (error) { throw new Error(`${index + 1}번 제품: ${error instanceof Error ? error.message : "입력 내용을 확인해 주세요"}`); }
  });
}

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
export const productImageUrl = (mediaId: string, outfitId: string, productId: string) => `/api/media/${mediaId}/outfits/${outfitId}/products/${productId}/image`;
export const isUploadedProductImageUrl = (value: string) => /^\/api\/media\/[\w-]{1,100}\/outfits\/[\w-]{1,100}\/products\/[\w-]{1,80}\/image(?:\?v=\d+)?$/.test(value);
export function normalizeOutfitImageUrl(value: string): string {
  const text = value.trim();
  return text.match(/^!?\[[^\]\n]*\]\((https?:\/\/\S+)\)$/)?.[1] ?? text;
}

export function safeOutfitUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

/** AI 제안과 관리자 입력 모두 저장 전에 검사한다. 유사 상품을 실제 착용품으로 자동 승격하지 않는다. */
export function parseOutfitFields(value: unknown): OutfitFields {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("착장 정보를 확인해 주세요");
  const raw = value as Record<string, unknown>;
  const result = { ...EMPTY_OUTFIT };
  if (raw.products !== undefined) result.products = parseOutfitProducts(raw.products);
  for (const key of ["description", "searchQuery", "brand", "product", "sourceUrl", "shopUrl", "advertiser"] as const) {
    const limit = key.endsWith("Url") ? 2000 : key === "description" ? 1500 : 200;
    if (typeof raw[key] !== "string" || raw[key].length > limit) throw new Error("입력 내용이 없거나 너무 깁니다");
    result[key] = raw[key].trim();
  }
  if (typeof raw.status !== "string" || !Object.hasOwn(OUTFIT_STATUS, raw.status)) throw new Error("확인 상태를 선택해 주세요");
  if (typeof raw.commerce !== "string" || !Object.hasOwn(OUTFIT_COMMERCE, raw.commerce)) throw new Error("광고·제휴 여부를 선택해 주세요");
  result.status = raw.status as OutfitFields["status"];
  result.commerce = raw.commerce as OutfitFields["commerce"];
  for (const key of ["sourceUrl", "shopUrl"] as const) if (result[key] && !safeOutfitUrl(result[key])) throw new Error("링크는 http 또는 https 주소를 입력해 주세요");
  if (result.status === "confirmed" && (!result.sourceUrl || !result.brand || !result.product)) throw new Error("확인된 착용품은 브랜드·상품명·확인 출처를 입력해 주세요");
  if (result.commerce !== "none" && (!result.shopUrl || !result.advertiser)) throw new Error("광고·제휴 상품은 판매 링크와 광고주·제휴사명을 입력해 주세요");
  if (raw.people !== undefined) {
    result.people = parseOutfitPeople(raw.people);
    if (result.products?.some(product => product.wearerId && !result.people!.some(person => person.id === product.wearerId))) throw new Error("제품의 착용 인물이 사진의 태그에 없습니다");
    for (const product of result.products ?? []) {
      const person = result.people.find(person => person.id === product.wearerId);
      if (product.detailBounds && person && !outfitBoundsWithin(product.detailBounds, person.bounds)) throw new Error("제품 확대 영역을 착용 인물 영역 안에 지정해 주세요");
    }
  }
  return result;
}

export function candidateTimes(durationSec: number): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  return [...new Set([0.2, 0.5, 0.8].map(ratio => Math.round(Math.min(durationSec * ratio, Math.max(0, durationSec - 0.1)) * 100) / 100))];
}

export function validOutfitTime(value: unknown, durationSec: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 86400 && (!durationSec || value < durationSec);
}
