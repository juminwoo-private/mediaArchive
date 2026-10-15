import { NextResponse } from "next/server";
import { outfitAccess, outfitBody, outfitError } from "@/lib/outfit-api";
import { outfitImage, relatedOutfitItems, getOutfits } from "@/lib/media-outfits";
import { captureOutfitDetail, cropOutfitPerson } from "@/lib/outfit-capture";
import { describeOutfit, searchOutfitImage, suggestOutfitInfo, inspectOutfitProduct } from "@/lib/outfit-analysis";
import { outfitContextFor } from "@/lib/outfit-search";
import { emptySuggestions, parseOutfitProducts, parseOutfitPeople, parseOutfitBounds, outfitBoundsWithin } from "@/lib/outfits-shared";
import { notFound } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string; outfitId: string }> }) {
  const { id, outfitId } = await params;
  const access = await outfitAccess(id, true);
  if (access.error) return access.error;
  const body = await outfitBody(req);
  if (!body || typeof body.action !== "string" || !["description", "search", "auto", "detail"].includes(body.action)) return outfitError(new Error("실행할 기능을 선택해 주세요"));
  if (body.includeDescription !== undefined && typeof body.includeDescription !== "boolean") return outfitError(new Error("자동 입력 옵션을 확인해 주세요"));
  const image = await outfitImage(id, outfitId);
  if (!image) return notFound();
  try {
    let products = body.products === undefined ? [] : parseOutfitProducts(body.products);
    const outfits = await getOutfits(id);
    const saved = outfits.find(outfit => outfit.id === outfitId);
    const people = body.people === undefined ? saved?.people ?? [] : parseOutfitPeople(body.people);
    if (products.some(product => product.wearerId && !people.some(person => person.id === product.wearerId))) throw new Error("제품의 착용 인물 태그를 확인해 주세요");
    if (body.wearerId !== undefined && typeof body.wearerId !== "string") throw new Error("분석할 인물을 선택해 주세요");
    const person = people.find(person => person.id === body.wearerId);
    if (body.wearerId && !person) throw new Error("분석할 인물 태그를 확인해 주세요");
    if (people.length && !person) throw new Error("사진에서 분석할 인물을 먼저 선택해 주세요");
    // 영상 제목·인물·날짜를 함께 보내 검색어와 출처 확인에 쓴다
    const context = await outfitContextFor(access.media!);
    let targetImage = image;
    if (person) {
      context.people = person.confirmed && person.name ? [person.name] : [];
      context.wearerId = person.id;
      products = products.filter(product => product.wearerId === person.id);
      if (body.action !== "detail") targetImage = await cropOutfitPerson(image, person.bounds);
    }
    if (body.action === "detail") {
      const product = products.find(product => product.id === body.productId);
      if (!product?.detailBounds || !saved) throw new Error("분석할 제품과 확대 영역을 먼저 지정해 주세요");
      if (person && !outfitBoundsWithin(product.detailBounds, person.bounds)) throw new Error("제품 영역을 선택한 인물 영역 안에 지정해 주세요");
      if (!Array.isArray(body.references) || body.references.length > 2) throw new Error("보조 사진은 2장까지 선택할 수 있습니다");
      const seen = new Set([outfitId]);
      const references = body.references.map(raw => {
        if (!raw || typeof raw !== "object") throw new Error("보조 사진을 확인해 주세요");
        const reference = raw as Record<string, unknown>;
        const outfit = outfits.find(outfit => outfit.id === reference.outfitId);
        if (!outfit || seen.has(outfit.id)) throw new Error("이 영상에 저장한 서로 다른 장면을 선택해 주세요");
        seen.add(outfit.id);
        return { outfit, bounds: parseOutfitBounds(reference.bounds) };
      });
      const notices: string[] = [];
      const detailImage = async (outfit: NonNullable<typeof saved>, bounds: NonNullable<typeof product.detailBounds>) => {
        try { return await captureOutfitDetail(access.media!.filePath, outfit.timeSec, bounds); }
        catch {
          const stored = await outfitImage(id, outfit.id);
          if (!stored) throw new Error("보조 사진을 찾을 수 없습니다");
          notices.push("원본 영상에서 확대하지 못해 저장된 사진을 잘랐습니다. 작은 로고·장식은 다른 선명한 장면을 추가해 주세요.");
          return cropOutfitPerson(stored, bounds);
        }
      };
      const images = [await detailImage(saved, product.detailBounds)];
      for (const reference of references) images.push(await detailImage(reference.outfit, reference.bounds));
      const result = await inspectOutfitProduct(images, context, product);
      if (person && !person.confirmed) result.notices.push("인물 이름을 확인하면 해당 인물의 브랜드 출처를 검색할 수 있습니다.");
      result.notices.push(...new Set(notices));
      return NextResponse.json(result);
    }
    if (body.action === "auto") {
      // 같은 날 다른 영상에 입력해 둔 착장은 외부 호출 없이 후보 맨 앞에 둔다
      const [result, related] = await Promise.all([suggestOutfitInfo(targetImage, context, body.includeDescription !== false, products),
        person ? Promise.resolve([]) : relatedOutfitItems(access.media!, context.date, access.user ?? null)]);
      if (person && !person.confirmed) result.notices.push("인물 이름을 입력하고 확인하면 해당 인물의 출처를 검색할 수 있습니다. 현재는 보이는 의상만 정리합니다.");
      return NextResponse.json({ ...result, items: [...related, ...result.items] });
    }
    if (body.action === "search") return NextResponse.json({ pages: await searchOutfitImage(targetImage) });
    const described = await describeOutfit(targetImage, context, products);
    return NextResponse.json({ ...emptySuggestions(), description: described.description, searchQuery: described.searchQuery, products: described.products });
  } catch (error) { return outfitError(error); }
}
