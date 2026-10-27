const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const { PrismaClient } = require("@prisma/client");
const { copyLocalLibrary } = require("../scripts/copy-local-library.cjs");
const root = path.resolve(__dirname, "..");
const ffmpeg = require("ffmpeg-static");
let tempDir, db, load, clip, user = null, publicOutfit, hiddenOutfit;
const owner = { id: "owner", username: "owner", role: "USER" };
const other = { id: "other", username: "other", role: "USER" };
const admin = { id: "admin", username: "admin", role: "ADMIN" };
const reservations = [], blocked = [];
const params = (id = "public", outfitId = publicOutfit?.id) => ({ params: Promise.resolve({ id, outfitId }) });
const request = (body, method = "POST") => new Request("http://local/api", { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const originalFetch = global.fetch;
const savedEnv = Object.fromEntries(["GEMINI_API_KEY", "GEMINI_SUMMARY_MODEL", "GOOGLE_VISION_API_KEY", "NAVER_CLIENT_ID", "NAVER_CLIENT_SECRET", "GEMINI_SEARCH_GROUNDING"].map(key => [key, process.env[key]]));
const described = (extra = {}) => ({ description: "파란 재킷이 보입니다.", searchQuery: "예지 워터밤 블루 재킷", queries: ["예지 워터밤 착장"], aliases: ["YEJI"], eventNames: ["WATERBOMB", "워터밤"], garments: [{ category: "아우터", product: "블루 크롭 재킷", description: "짧은 기장의 파란 재킷", color: "블루" }], ...extra });
const slotsIn = options => JSON.parse(JSON.parse(options.body).contents[0].parts[0].text.split("제품 ID 목록(JSON, 참고 데이터): ")[1].split("\n")[0]);
const gemini = (value, options) => {
  if (options && value.garments) value = { ...value, garments: value.garments.map((item, index) => ({ ...item, id: item.id ?? slotsIn(options)[index].id })) };
  return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(value) }] } }] });
};

function modules(stubs) {
  const cache = new Map();
  const read = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.paths = module.paths;
    mod.require = name => {
      if (Object.hasOwn(stubs, name)) return stubs[name];
      if (name.startsWith("@/")) return read(path.resolve(root, name.slice(2) + ".ts"));
      if (name.startsWith(".")) return read(path.resolve(path.dirname(filename), name + ".ts"));
      return require(name);
    };
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
    return mod.exports;
  };
  return filename => read(path.resolve(root, filename));
}

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "outfit-test-"));
  clip = path.join(tempDir, "무대 사진 테스트.mp4");
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=2", "-c:v", "libx264", "-threads", "1", clip]);
  db = new PrismaClient({ datasources: { db: { url: `file:${path.join(tempDir, "test.db").replaceAll("\\", "/")}` } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8", cwd: root });
  for (const statement of sql.split(";").map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  await db.$executeRawUnsafe('DROP TABLE "MediaOutfit"');
  for (const account of [owner, other, admin]) await db.user.create({ data: { ...account, password: "test" } });
  for (const id of ["public", "hidden", "foreign"]) await db.media.create({ data: { id, title: id, type: "VIDEO", userId: id === "foreign" ? other.id : owner.id, isHidden: id === "hidden", filePath: clip, durationSec: 2 } });
  load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/downloader": { findFfmpeg: () => ffmpeg },
    "@/lib/api-auth": { getSessionUser: async () => user, unauthorized: () => Response.json({}, { status: 401 }), notFound: () => Response.json({}, { status: 404 }), forbidden: () => Response.json({}, { status: 403 }), canEditMedia: (u, m) => !!u && (u.role === "ADMIN" || u.id === m.userId) },
    "@/lib/discovery-quota": { reserveDiscoveryQuota: async provider => reservations.push(provider), blockDiscoveryQuota: async provider => blocked.push(provider), quotaDay: () => "2026-10-13" },
  });
  // Prisma가 첫 쿼리 때 프로젝트 .env를 process.env에 읽어 오므로, 실제 키·검색 설정이 테스트에 섞이지 않게 비운다 (각 테스트가 필요한 값만 넣음)
  for (const key of Object.keys(savedEnv)) delete process.env[key];
});

// 분석 결과 기억(30분)·Google 검색 거절 기록이 다른 테스트의 가짜 응답에 섞이지 않게 테스트마다 비운다
test.beforeEach(() => load?.("lib/outfit-analysis.ts").resetOutfitAnalysisState());

test.after(async () => {
  global.fetch = originalFetch;
  for (const [key, value] of Object.entries(savedEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await db?.$disconnect();
  if (tempDir && path.resolve(tempDir).startsWith(path.join(os.tmpdir(), "outfit-test-"))) fs.rmSync(tempDir, { recursive: true, force: true });
});

test("기존 DB에 새 표만 추가하고 실제 FFmpeg 장면을 JPEG로 저장한다", async () => {
  const api = load("app/api/media/[id]/outfits/route.ts");
  user = owner;
  const response = await api.POST(request({ timeSec: 0.5 }), params());
  assert.equal(response.status, 201);
  publicOutfit = (await response.json()).outfit;
  assert.equal(publicOutfit.timeSec, 0.5);
  assert.equal(publicOutfit.status, "unknown");
  const photoApi = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  const photo = await photoApi.GET(new Request("http://local/api"), params());
  const bytes = new Uint8Array(await photo.arrayBuffer());
  assert.equal(photo.headers.get("Content-Type"), "image/jpeg");
  assert.match(photo.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual([...bytes.slice(0, 2)], [255, 216]);
  assert.ok(bytes.length < 1024 * 1024);
  assert.equal(await db.user.count(), 3);
  assert.equal(await db.media.count(), 3);
  user = { ...owner, secretMode: true };
  hiddenOutfit = (await (await api.POST(request({ timeSec: 0.8 }), params("hidden"))).json()).outfit;
});

test("숨긴 사진·목록·편집·외부 분석은 영상과 같은 접근 권한을 적용한다", async () => {
  const listApi = load("app/api/media/[id]/outfits/route.ts");
  const photoApi = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  const candidatesApi = load("app/api/media/[id]/outfits/candidates/route.ts");
  const analyzeApi = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  for (const account of [null, owner, admin, { ...other, secretMode: true }]) {
    user = account;
    assert.equal((await listApi.GET(new Request("http://local/api"), params("hidden"))).status, 404);
    assert.equal((await photoApi.GET(new Request("http://local/api"), params("hidden", hiddenOutfit.id))).status, 404);
    assert.equal((await candidatesApi.POST(request({}), params("hidden"))).status, account ? 404 : 401);
    assert.equal((await analyzeApi.POST(request({ action: "description" }), params("hidden", hiddenOutfit.id))).status, account ? 404 : 401);
    assert.equal((await analyzeApi.POST(request({ action: "auto" }), params("hidden", hiddenOutfit.id))).status, account ? 404 : 401);
  }
  for (const account of [owner, admin]) {
    user = { ...account, secretMode: true };
    assert.equal((await photoApi.GET(new Request("http://local/api"), params("hidden", hiddenOutfit.id))).status, 200);
  }
  user = other;
  assert.equal((await listApi.POST(request({ timeSec: 1 }), params())).status, 403);
  assert.equal((await photoApi.DELETE(request({}), params())).status, 403);
  user = null;
  assert.equal((await photoApi.GET(new Request("http://local/api"), params())).status, 200);
  assert.equal((await photoApi.PATCH(request({}), params())).status, 401);
  user = owner;
  assert.equal((await photoApi.GET(new Request("http://local/api"), params("foreign", publicOutfit.id))).status, 404);
});

test("후보는 세 장이며 사용자·영상에 묶이고 잘못된 시각을 거절한다", async () => {
  user = owner;
  const api = load("app/api/media/[id]/outfits/route.ts");
  for (const timeSec of [null, "1", -1, 2, 86401]) assert.equal((await api.POST(request({ timeSec }), params())).status, 400);
  const candidatesApi = load("app/api/media/[id]/outfits/candidates/route.ts");
  const response = await candidatesApi.POST(request({}), params());
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.candidates.map(frame => frame.timeSec), [0.4, 1, 1.6]);
  assert.equal((await candidatesApi.GET(new Request(`http://local${data.candidates[0].imageUrl}`), params())).status, 200);
  user = admin;
  assert.equal((await candidatesApi.GET(new Request(`http://local${data.candidates[0].imageUrl}`), params())).status, 404);
  assert.equal((await api.POST(request({ ticket: data.ticket, index: 0 }), params())).status, 400);
  user = owner;
  assert.equal((await api.POST(request({ ticket: data.ticket, index: -1 }), params())).status, 400);
  const saved = await api.POST(request({ ticket: data.ticket, index: 1 }), params());
  assert.equal(saved.status, 201);
  assert.equal((await saved.json()).outfit.timeSec, 1);
});

test("출처 없는 착용 확정·잘못된 링크·광고주 없는 제휴 상품을 저장하지 않는다", async () => {
  user = owner;
  const api = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  const shared = load("lib/outfits-shared.ts");
  const fields = { ...shared.EMPTY_OUTFIT, description: "블루 재킷", brand: "브랜드", product: "재킷" };
  for (const invalid of [{ status: "confirmed" }, { sourceUrl: "javascript:alert(1)" }, { shopUrl: "file:///C:/secret" }, { sourceUrl: "https://user:password@example.com" }, { commerce: "affiliate", shopUrl: "https://example.com/item" }, { commerce: "bogus" }, { status: "toString" }, { description: "x".repeat(1501) }]) {
    assert.equal((await api.PATCH(request({ ...fields, ...invalid }, "PATCH"), params())).status, 400);
  }
  const saved = await api.PATCH(request({ ...fields, status: "similar", commerce: "affiliate", advertiser: "테스트 제휴사", shopUrl: "https://example.com/item" }, "PATCH"), params());
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).outfit.commerce, "affiliate");
  const confirmed = await api.PATCH(request({ ...fields, status: "confirmed", sourceUrl: "https://example.com/source" }, "PATCH"), params());
  assert.equal(confirmed.status, 200);
});

test("AI 설명은 초안으로만 반환하고 외부 응답·실패·키 누락을 검사한다", async () => {
  user = owner;
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GEMINI_SUMMARY_MODEL = "gemini-2.5-flash-lite";
  const api = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  let sent;
  global.fetch = async (_url, options) => { sent = JSON.parse(options.body); return gemini(described({ brand: "추측한 브랜드" }), options); };
  const response = await api.POST(request({ action: "description" }), params());
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.description, "파란 재킷이 보입니다.");
  // 사진만 보고 브랜드를 추측해 채우지 않는다
  assert.equal(data.brand, ""); assert.equal(data.product, ""); assert.equal(data.sourceUrl, "");
  assert.deepEqual(data.products.map(item => [item.category, item.product, item.color]), [["아우터", "블루 크롭 재킷", "블루"]]);
  assert.match(sent.contents[0].parts[0].text, /영상 제목: public/);
  assert.equal(sent.contents[0].parts[1].inlineData.mimeType, "image/jpeg");
  assert.ok(sent.contents[0].parts[1].inlineData.data.length > 0);
  assert.deepEqual(sent.generationConfig.responseSchema.required, ["description", "searchQuery", "queries", "aliases", "eventNames", "garments"]);
  assert.equal(sent.tools, undefined);
  assert.equal(reservations.at(-1), "gemini");
  const rows = await load("lib/media-outfits.ts").getOutfits("public");
  assert.equal(rows.find(row => row.id === publicOutfit.id).description, "블루 재킷");
  for (const invalid of [{ description: "" }, { searchQuery: "x".repeat(201) }, { description: [] }]) {
    global.fetch = async () => gemini(described(invalid));
    assert.equal((await api.POST(request({ action: "description" }), params())).status, 400);
  }
  global.fetch = async () => Response.json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "{}" }] } }] });
  assert.equal((await api.POST(request({ action: "description" }), params())).status, 400);
  global.fetch = async () => new Response("", { status: 429 });
  assert.equal((await api.POST(request({ action: "description" }), params())).status, 400);
  assert.equal(blocked.at(-1), "gemini");
  delete process.env.GEMINI_API_KEY;
  global.fetch = async () => { throw new Error("키 없이 외부 호출하면 안 됨"); };
  assert.equal((await api.POST(request({ action: "description" }), params())).status, 400);
});

test("이미지 검색 페이지는 안전한 링크만 반환하고 착용 확정 상태를 변경하지 않는다", async () => {
  process.env.GOOGLE_VISION_API_KEY = "test-key";
  global.fetch = async () => Response.json({ responses: [{ webDetection: { pagesWithMatchingImages: [{ pageTitle: "<b>상품 후보</b>", url: "https://example.com/item" }, { pageTitle: "위험", url: "javascript:alert(1)" }, { pageTitle: "중복", url: "https://example.com/item" }] } }] });
  const api = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  const response = await api.POST(request({ action: "search" }), params());
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.pages.length, 1);
  assert.equal(data.pages[0].url, "https://example.com/item");
  assert.equal(reservations.at(-1), "vision");
  assert.equal((await load("lib/media-outfits.ts").getOutfits("public")).find(row => row.id === publicOutfit.id).status, "confirmed");
});

test("자동 입력은 설명·검색어를 반환하고 Vision은 부르지 않으며, 같은 요청은 다시 호출하지 않고 확인 전에는 DB를 바꾸지 않는다", async () => {
  user = owner;
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GOOGLE_VISION_API_KEY = "test-key";
  let aiCalls = 0, visionCalls = 0;
  global.fetch = async (url, options) => {
    if (String(url).includes("generativelanguage")) {
      aiCalls++;
      return gemini(described({ description: "검은 재킷과 흰 셔츠", searchQuery: "블랙 재킷 화이트 셔츠" }), options);
    }
    visionCalls++;
    return Response.json({ responses: [{ webDetection: { pagesWithMatchingImages: [{ pageTitle: "출처 후보", url: "https://example.com/candidate" }] } }] });
  };
  const before = (await load("lib/media-outfits.ts").getOutfits("public")).find(row => row.id === publicOutfit.id);
  const api = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  const response = await api.POST(request({ action: "auto" }), params());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.description, "검은 재킷과 흰 셔츠");
  assert.equal(result.searchQuery, "블랙 재킷 화이트 셔츠");
  // 검색 연결이 없으면 근거가 없으므로 브랜드·상품명은 비운다
  assert.equal(result.brand, ""); assert.equal(result.product, ""); assert.deepEqual(result.items, []);
  // Vision 이미지 검색은 "이미지로 출처 검색" 버튼에서만 쓴다
  assert.deepEqual(result.pages, []);
  assert.deepEqual(result.notices, ["출처 검색(네이버·Google)이 연결되지 않아 브랜드·상품명은 비워 두었습니다."]);
  assert.equal(result.cached, undefined);
  assert.equal(aiCalls, 1); assert.equal(visionCalls, 0);
  assert.deepEqual((await load("lib/media-outfits.ts").getOutfits("public")).find(row => row.id === publicOutfit.id), before);
  // 같은 사진·같은 입력은 30분 동안 외부 호출 없이 이전 결과를 다시 쓴다
  const again = await (await api.POST(request({ action: "auto" }), params())).json();
  assert.equal(again.cached, true); assert.equal(again.description, result.description);
  // 채울 항목이 없으면 외부 호출을 하지 않는다
  const nothing = await (await api.POST(request({ action: "auto", includeDescription: false }), params())).json();
  assert.match(nothing.notices[0], /새로 찾지 않았습니다/);
  assert.equal(aiCalls, 1); assert.equal(visionCalls, 0);
  assert.equal((await api.POST(request({ action: "auto", includeDescription: "false" }), params())).status, 400);
  assert.equal((await api.POST(request({ action: ["auto"] }), params())).status, 400);
});

test("자동 입력은 출처가 확인된 브랜드·상품명·출처를 채우고 기존 값·협찬 정보를 보존한다", () => {
  const { fillOutfitDraft, EMPTY_OUTFIT } = load("lib/outfits-shared.ts");
  const suggestions = { description: "AI 설명", searchQuery: "AI 검색어", brand: "브랜드 후보", product: "상품명 후보", sourceUrl: "https://example.com/post", items: [], pages: [{ title: "후보", url: "https://example.com" }], notices: [] };
  const result = fillOutfitDraft(EMPTY_OUTFIT, suggestions);
  assert.equal(result.description, "AI 설명"); assert.equal(result.searchQuery, "AI 검색어");
  assert.equal(result.status, "estimated"); assert.equal(result.brand, "브랜드 후보"); assert.equal(result.product, "상품명 후보"); assert.equal(result.sourceUrl, "https://example.com/post"); assert.equal(result.shopUrl, "");
  const entered = { ...EMPTY_OUTFIT, description: "직접 작성한 설명", brand: "입력한 브랜드", product: "입력한 상품", status: "confirmed", sourceUrl: "https://example.com/source", commerce: "sponsored", advertiser: "광고주", shopUrl: "https://example.com/shop" };
  assert.deepEqual(fillOutfitDraft(entered, suggestions), { ...entered, searchQuery: "AI 검색어" });
  assert.deepEqual(fillOutfitDraft({ ...entered, searchQuery: "직접 작성한 검색어" }, suggestions), { ...entered, searchQuery: "직접 작성한 검색어" });
  assert.equal(fillOutfitDraft({ ...entered, product: "" }, suggestions).status, "estimated");
  assert.equal(fillOutfitDraft(EMPTY_OUTFIT, { ...suggestions, brand: "", product: "" }).status, "unknown");
});

test("추정 브랜드·상품명은 출처 없이 저장·재조회되며 확인됨으로 승격되지 않는다", async () => {
  user = owner;
  const { fillOutfitDraft, EMPTY_OUTFIT, parseOutfitFields } = load("lib/outfits-shared.ts");
  const fields = fillOutfitDraft(EMPTY_OUTFIT, { description: "AI 설명", searchQuery: "블랙 재킷", brand: "브랜드 후보", product: "블랙 크롭 재킷", sourceUrl: "", items: [], pages: [], notices: [] });
  assert.equal(parseOutfitFields(fields).status, "estimated");
  const api = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  const response = await api.PATCH(request(fields, "PATCH"), params());
  assert.equal(response.status, 200);
  const saved = (await load("lib/media-outfits.ts").getOutfits("public")).find(row => row.id === publicOutfit.id);
  assert.equal(saved.brand, fields.brand); assert.equal(saved.product, fields.product); assert.equal(saved.status, "estimated"); assert.equal(saved.sourceUrl, "");
});

test("착용 제품을 품목별 상세 정보로 저장하고 기존 대표 필드를 첫 제품과 맞춘다", async () => {
  user = owner;
  const shared = load("lib/outfits-shared.ts");
  const products = [
    { ...shared.newOutfitProduct("상의"), id: "top-1", brand: "미우미우", product: "크롭 니트", description: "리브 조직", color: "아이보리", price: "₩1,200,000", imageUrl: "https://example.com/top.jpg", sourceUrl: "https://example.com/source", sourceTitle: "예지 워터밤 착장", evidence: "예지가 입은 미우미우 크롭 니트", shopUrl: "https://example.com/shop", status: "confirmed" },
    { ...shared.newOutfitProduct("하의"), id: "bottom-1", product: "블랙 플리츠 미니 스커트", description: "주름 디테일", color: "블랙", status: "estimated" },
  ];
  const fields = shared.withOutfitProducts({ ...shared.EMPTY_OUTFIT, description: "두 제품 착장" }, products);
  const api = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  assert.equal((await api.PATCH(request(fields, "PATCH"), params())).status, 200);
  const saved = (await load("lib/media-outfits.ts").getOutfits("public")).find(row => row.id === publicOutfit.id);
  assert.equal(saved.products.length, 2);
  assert.deepEqual(saved.products.map(item => [item.category, item.brand, item.product, item.color]), [["상의", "미우미우", "크롭 니트", "아이보리"], ["하의", "", "블랙 플리츠 미니 스커트", "블랙"]]);
  assert.equal(saved.brand, "미우미우"); assert.equal(saved.product, "크롭 니트");
  assert.equal(saved.products[0].evidence, products[0].evidence); assert.equal(saved.products[0].sourceTitle, products[0].sourceTitle);
  for (const invalid of [[{ ...products[0], imageUrl: "file:///secret" }], [{ ...products[0], category: "자동차" }], [{ ...products[0], evidence: {} }], [{ ...products[0], evidence: "x".repeat(801) }], Array.from({ length: 13 }, (_, index) => ({ ...products[1], id: `many-${index}` }))]) {
    assert.throws(() => shared.parseOutfitFields({ ...fields, products: invalid }));
  }
});

test("자동 입력 일부 실패·전체 실패·키 누락에도 저장된 사진과 기존 정보가 유지된다", async () => {
  user = owner;
  const api = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  const image = Buffer.from(await load("lib/media-outfits.ts").outfitImage("public", publicOutfit.id));
  global.fetch = async url => String(url).includes("generativelanguage") ? new Response("", { status: 503 }) : Response.json({ responses: [{ webDetection: { pagesWithMatchingImages: [{ url: "https://example.com/candidate" }] } }] });
  const partial = await (await api.POST(request({ action: "auto" }), params())).json();
  assert.equal(partial.description, ""); assert.equal(partial.pages.length, 0); assert.equal(partial.notices.length, 1);
  delete process.env.GOOGLE_VISION_API_KEY;
  // 실패한 결과는 기억하지 않으므로 같은 요청을 다시 보내면 다시 호출한다
  global.fetch = async () => { throw new Error("테스트 연결 실패"); };
  const failed = await (await api.POST(request({ action: "auto" }), params())).json();
  assert.equal(failed.cached, undefined);
  assert.equal(failed.description, ""); assert.equal(failed.pages.length, 0); assert.match(failed.notices[0], /연결 실패/);
  assert.deepEqual(Buffer.from(await load("lib/media-outfits.ts").outfitImage("public", publicOutfit.id)), image);
  delete process.env.GEMINI_API_KEY;
  let calls = 0;
  global.fetch = async () => { calls++; throw new Error("키 없이 호출하면 안 됨"); };
  assert.equal((await api.POST(request({ action: "auto" }), params())).status, 400);
  assert.equal(calls, 0);
});

test("영상 제목의 날짜·여러 인물 이름을 읽고, 근거 문장이 문서에 있고 브랜드·인물·행사가 맞을 때만 확인됨으로 본다", () => {
  const search = load("lib/outfit-search.ts");
  assert.equal(search.titleDate("예지 fancam - 250704 #WATERBOMB2025"), "2025-07-04");
  assert.equal(search.titleDate("1080p 999999 영상"), null);
  const context = search.buildOutfitContext("예지 Yeji fancam - 250704 #WATERBOMB2025 #워터밤", "예지,류진", null);
  assert.deepEqual(context.people, ["예지", "류진"]);
  // 제목에 없는 표기("Hwang Yeji")는 인물 확인에 쓰지 않는다
  const terms = search.matchTerms(context, ["Yeji", "Hwang Yeji"], ["WATERBOMB", "서울 콘서트"]);
  assert.deepEqual(terms.people, ["예지", "류진", "yeji"]);
  assert.deepEqual(terms.events, ["waterbomb"]);
  const evidence = "Yeji wore a Miu Miu cropped knit top ($320) at WATERBOMB 2025.";
  const page = { url: "https://example.com/post", title: "워터밤 착장", text: evidence, imageUrl: "https://example.com/product.jpg" };
  const items = search.verifyItems([
    { category: "상의", brand: "Miu Miu", product: "cropped knit top", price: "$320", evidence },
    { category: "하의", brand: "Levi's", product: "데님 쇼츠", evidence: "She wore a Levi's denim short" },
    { category: "하의", brand: "Prada", product: "데님 쇼츠", evidence: "and denim shorts" },
  ], [page], terms);
  assert.equal(items.length, 1);
  assert.deepEqual(items.map(item => [item.brand, item.verified, item.sourceUrl]), [["Miu Miu", true, page.url]]);
  assert.equal(items[0].price, "$320"); assert.equal(items[0].imageUrl, undefined); assert.equal(items[0].evidence, evidence);
  const otherEvent = { ...page, text: "Yeji wore a Miu Miu cropped knit top at the airport." };
  assert.equal(search.verifyItems([{ category: "상의", brand: "Miu Miu", product: "cropped knit top", evidence: "Yeji wore a Miu Miu cropped knit top" }], [otherEvent], terms)[0].verified, false);
  // 멤버별 착장을 모은 글: 위쪽 제목의 예지가 아니라 근거 문장 근처의 인물(류진)을 본다
  const roundup = { ...page, text: `예지 워터밤 2025 착장 모음\n${"무대 사진과 현장 분위기 설명이 이어집니다. ".repeat(20)}\n류진은 미우미우 크롭 니트를 입었다.` };
  const onlyYeji = search.matchTerms(search.buildOutfitContext("예지 250704 #WATERBOMB2025", "예지", null), [], ["WATERBOMB"]);
  assert.equal(search.verifyItems([{ category: "상의", brand: "미우미우", product: "크롭 니트", evidence: "류진은 미우미우 크롭 니트를 입었다." }], [roundup], onlyYeji)[0].verified, false);
});

test("문서 읽기는 내부 주소와 내부로 넘겨주는 주소를 요청하지 않는다", async () => {
  const search = load("lib/outfit-search.ts");
  const requested = [];
  global.fetch = async url => { requested.push(String(url)); return new Response("", { status: 302, headers: { location: "http://192.168.0.10/admin" } }); };
  for (const url of ["http://127.0.0.1/", "http://[::1]/", "http://100.100.1.1/", "https://example.com:8443/", "file:///C:/secret"]) assert.equal(await search.fetchSourcePage(url), null);
  assert.equal(requested.length, 0);
  assert.equal(await search.fetchSourcePage("https://93.184.216.34/redirect"), null);
  assert.deepEqual(requested, ["https://93.184.216.34/redirect"]);
  global.fetch = async () => new Response("<html><head><title>글 &amp; 제목</title><meta property='og:image' content='/product.jpg'><script>bad()</script></head><body><p>첫 줄</p><p>둘째&nbsp;줄</p></body></html>", { headers: { "content-type": "text/html; charset=utf-8" } });
  const page = await search.fetchSourcePage("https://93.184.216.34/post");
  assert.deepEqual(page, { url: "https://93.184.216.34/post", title: "글 & 제목", text: "첫 줄\n둘째 줄", imageUrl: "https://93.184.216.34/product.jpg" });
});

test("상품명·인물·행사 연도·전체 날짜를 제품 근거와 대조하고 다른 상품 가격을 제외한다", () => {
  const { verifyItems, matchTerms, buildOutfitContext } = load("lib/outfit-search.ts");
  const terms = matchTerms(buildOutfitContext("예지 Yeji 250704 WATERBOMB 워터밤", "예지", null), ["Yeji"], ["WATERBOMB", "워터밤"]);
  const sourceUrl = "https://example.com/source";
  const verify = (evidence, extra = {}, pageExtra = {}) => verifyItems([{ category: "상의", brand: "Miu Miu", product: "Knit Top", evidence, ...extra }],
    [{ url: sourceUrl, title: "WATERBOMB 2025", text: evidence, ...pageExtra }], terms);
  const good = "Yeji wore Miu Miu Knit Top ($320) at WATERBOMB 2025.";
  assert.deepEqual(verify(good, { product: "Invented Luxury Top" }), []);
  assert.equal(verify(good, { price: "$320" })[0].price, "$320");
  for (const evidence of ["Yeji was on stage. Ryujin wore Miu Miu Knit Top at WATERBOMB 2025.",
    "Yeji watched Ryujin wearing Miu Miu Knit Top at WATERBOMB 2025.",
    "예지와 함께 류진은 Miu Miu Knit Top을 입었다."]) {
    assert.equal(verify(evidence)[0].verified, false, evidence);
    assert.match(verify(evidence)[0].verificationReason, /인물/);
  }
  for (const [evidence, page] of [[good, { title: "WATERBOMB 2024" }],
    ["Yeji wore Miu Miu Knit Top on 2024년 7월 4일.", {}],
    ["Yeji wore Miu Miu Knit Top on July 4, 2024.", {}],
    [good, { title: "워터밤 착장", text: `2024-07-04\n${good}` }]]) {
    assert.equal(verify(evidence, {}, page)[0].verified, false);
    assert.match(verify(evidence, {}, page)[0].verificationReason, /날짜/);
  }
  assert.equal(verify("Yeji wore Miu Miu Knit Top on 7월 4일.", {}, { title: "공항 패션" })[0].verified, false);
  assert.equal(verify("Yeji wore Miu Miu Knit Top and Prada shoes ($990) at WATERBOMB 2025.", { price: "$990" })[0].price, undefined);
  assert.equal(verify(good, { price: "$990" }, { text: `${good}\nPrada Shoes $990` })[0].price, undefined);
  // AI가 적은 주소(Google 중간 전달 주소 등)가 달라도 근거 문장이 실제로 있는 문서를 출처로 쓴다
  const redirected = verify(good, { sourceUrl: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc" });
  assert.equal(redirected[0].verified, true); assert.equal(redirected[0].sourceUrl, sourceUrl);
  assert.deepEqual(verify(good, {}, { text: "다른 글" }), []);
  // 근거 문장이 여러 문서에 있으면 AI가 적은 문서(모바일 주소 차이 무시)를 고른다
  const blogs = [{ url: "https://m.blog.naver.com/a/1", title: "WATERBOMB 2025", text: good }, { url: "https://m.blog.naver.com/b/2", title: "WATERBOMB 2025", text: good }];
  assert.deepEqual(verifyItems([{ category: "상의", brand: "Miu Miu", product: "Knit Top", evidence: good, sourceUrl: "https://blog.naver.com/b/2/" }], blogs, terms).map(item => item.sourceUrl), [blogs[1].url]);
  const pages = [{ url: sourceUrl, title: "WATERBOMB 2024", text: good }, { url: `${sourceUrl}/correct`, title: "WATERBOMB 2025", text: good }];
  const best = verifyItems([{ category: "상의", brand: "Miu Miu", product: "Knit Top", evidence: good }], pages, terms);
  assert.equal(best.length, 1); assert.equal(best[0].sourceUrl, pages[1].url); assert.equal(best[0].verified, true);
});

test("두 상의를 ID로 구별하며 후보 충돌·종류 불일치·기존 확정 정보를 자동 덮어쓰지 않는다", () => {
  const { applyVerifiedItems } = load("lib/outfit-analysis.ts");
  const { newOutfitProduct, fillOutfitDraft, EMPTY_OUTFIT, emptySuggestions } = load("lib/outfits-shared.ts");
  const products = [{ ...newOutfitProduct(), id: "inner", product: "안쪽 화이트 탑", commerce: "affiliate", advertiser: "제휴사", shopUrl: "https://example.com/shop" },
    { ...newOutfitProduct(), id: "outer", product: "겉쪽 블랙 탑" }];
  const candidate = { origin: "web", garmentId: "outer", category: "상의", brand: "Miu Miu", product: "Knit Top", sourceUrl: "https://example.com/source", sourceTitle: "착장 출처", evidence: "Yeji wore Miu Miu Knit Top", verified: true };
  const applied = applyVerifiedItems(products, [candidate]);
  assert.deepEqual(applied[0], products[0]); assert.equal(applied[1].brand, "Miu Miu");
  for (const items of [[{ ...candidate, garmentId: "unknown" }], [{ ...candidate, garmentId: undefined }], [{ ...candidate, category: "아우터" }],
    [candidate, { ...candidate, brand: "Prada", product: "Other Top" }]]) assert.deepEqual(applyVerifiedItems(products, items), products);
  assert.deepEqual(applyVerifiedItems([{ ...products[1], status: "confirmed" }], [candidate]), [{ ...products[1], status: "confirmed" }]);
  const third = { ...newOutfitProduct(), id: "third", product: "레이어드 탑" };
  const suggestions = { ...emptySuggestions(), products: [...applied, third] };
  const merged = fillOutfitDraft({ ...EMPTY_OUTFIT, products }, suggestions);
  assert.deepEqual(merged.products.map(item => item.id), ["inner", "outer", "third"]);
  assert.equal(merged.products[1].evidence, candidate.evidence); assert.equal(merged.products[1].status, "estimated");
  assert.equal(merged.products[0].advertiser, "제휴사"); assert.equal(merged.products[0].shopUrl, "https://example.com/shop");
  const manual = { ...products[1], brand: "직접 입력", product: "수동 상품", sourceUrl: "https://example.com/manual" };
  assert.deepEqual(fillOutfitDraft({ ...EMPTY_OUTFIT, products: [manual] }, { ...emptySuggestions(), products: [applied[1]] }).products[0], manual);
});

test("분석 API는 잘못된 제품 목록을 외부 전송 전에 거절하고 기존 ID를 유지한다", async t => {
  user = owner;
  process.env.GEMINI_API_KEY = "test-key";
  t.after(() => { delete process.env.GEMINI_API_KEY; });
  const { newOutfitProduct } = load("lib/outfits-shared.ts");
  const api = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  let calls = 0;
  const product = { ...newOutfitProduct("상의"), id: "saved-top", product: "직접 쓴 탑", brand: "수동 브랜드" };
  global.fetch = async (_url, options) => {
    calls++;
    const slots = slotsIn(options);
    assert.equal(slots[0].id, product.id);
    return gemini(described({ garments: [
      { id: product.id, category: "상의", product: "다른 이름", description: "리브 조직", color: "화이트" },
      { id: product.id, category: "상의", product: "중복", description: "", color: "" },
      { id: "ai-invented-id", category: "상의", product: "임의 ID", description: "", color: "" },
    ] }), options);
  };
  for (const products of [{}, [{ ...product, evidence: [] }], [product, product]]) assert.equal((await api.POST(request({ action: "auto", products }), params())).status, 400);
  assert.equal(calls, 0);
  const result = await (await api.POST(request({ action: "description", products: [product] }), params())).json();
  assert.equal(result.products.length, 1); assert.equal(result.products[0].id, product.id); assert.equal(result.products[0].product, product.product); assert.equal(result.products[0].brand, product.brand);
});

test("네이버 문서에서 확인된 착용품만 채우고, 근거가 맞지 않으면 비워 둔다", async t => {
  t.after(() => { for (const key of ["GEMINI_API_KEY", "NAVER_CLIENT_ID", "NAVER_CLIENT_SECRET"]) delete process.env[key]; });
  Object.assign(process.env, { GEMINI_API_KEY: "test-key", NAVER_CLIENT_ID: "id", NAVER_CLIENT_SECRET: "secret" });
  const { suggestOutfitInfo } = load("lib/outfit-analysis.ts");
  const { buildOutfitContext } = load("lib/outfit-search.ts");
  const context = buildOutfitContext("예지 Yeji fancam - 250704 #WATERBOMB2025 #워터밤", "예지", null);
  const image = new Uint8Array([255, 216, 255, 217]);
  const article = "<html><title>예지 워터밤 착장 정보</title><body><p>250704 워터밤 서울 예지 착장 정보</p><p>예지가 입은 상의는 미우미우 크롭 니트입니다.</p></body></html>";
  const run = async evidence => {
    load("lib/outfit-analysis.ts").resetOutfitAnalysisState(); // 같은 사진·입력이라 이전 결과 기억을 비운다
    const calls = { gemini: 0, naver: 0 };
    global.fetch = async (url, options) => {
      const address = String(url);
      if (address.includes("generativelanguage")) {
        calls.gemini++;
        return gemini(calls.gemini === 1 ? described({ garments: [{ category: "상의", product: "블루 니트", description: "파란 상의", color: "블루" }] }) : { items: [{ garmentId: slotsIn(options)[0].id, category: "상의", brand: "미우미우", product: "크롭 니트", sourceUrl: "https://93.184.216.34/post", evidence }] }, options);
      }
      if (address.includes("openapi.naver.com")) {
        calls.naver++;
        assert.equal(options.headers["X-Naver-Client-Id"], "id");
        return Response.json({ items: [
          { title: "<b>예지</b> 워터밤 착장", link: "https://93.184.216.34/post", description: "250704 <b>워터밤</b> 예지 의상" },
          { title: "다른 아이돌 공항 패션", link: "https://93.184.216.35/other", description: "공항 패션" },
        ] });
      }
      if (address === "https://93.184.216.34/post") return new Response(article, { headers: { "content-type": "text/html; charset=utf-8" } });
      throw new Error(`예상하지 못한 요청 ${address}`);
    };
    return { result: await suggestOutfitInfo(image, context, false), calls };
  };
  const { result, calls } = await run("예지가 입은 상의는 미우미우 크롭 니트입니다.");
  assert.equal(result.brand, "미우미우"); assert.equal(result.product, "크롭 니트"); assert.equal(result.sourceUrl, "https://93.184.216.34/post");
  assert.equal(result.items[0].verified, true);
  assert.deepEqual(result.notices, []);
  assert.equal(calls.gemini, 2); assert.equal(calls.naver, 2);
  assert.ok(result.pages.some(page => page.url === "https://93.184.216.34/post"));
  const invented = await run("예지는 미우미우 니트를 즐겨 입습니다.");
  assert.equal(invented.result.brand, ""); assert.equal(invented.result.sourceUrl, ""); assert.deepEqual(invented.result.items, []);
  assert.match(invented.result.notices.join(" "), /찾지 못해 비워/);
  // 모든 제품에 브랜드·상품명이 있으면 검색이 연결되어 있어도 부르지 않는다
  let extraCalls = 0;
  global.fetch = async () => { extraCalls++; throw new Error("호출하면 안 됨"); };
  const filled = [{ ...load("lib/outfits-shared.ts").newOutfitProduct(), brand: "미우미우", product: "크롭 니트" }];
  const skipped = await suggestOutfitInfo(image, context, false, filled);
  assert.equal(extraCalls, 0); assert.match(skipped.notices[0], /새로 찾을 정보가 없습니다/);
});

test("같은 인물·같은 날 다른 영상에 입력한 착장을 후보로 주고, 볼 수 없는 영상·다른 날 영상은 뺀다", async t => {
  const outfits = load("lib/media-outfits.ts");
  const { EMPTY_OUTFIT } = load("lib/outfits-shared.ts");
  const person = await db.person.create({ data: { name: "예지" } });
  const ids = ["day-a", "day-b", "day-hidden", "day-other"];
  t.after(async () => { await db.media.deleteMany({ where: { id: { in: ids } } }); await db.person.delete({ where: { id: person.id } }); });
  const titles = { "day-a": "예지 250704 워터밤 직캠 A", "day-b": "예지 250704 워터밤 직캠 B", "day-hidden": "예지 250704 워터밤 숨김", "day-other": "예지 250801 다른 행사" };
  for (const id of ids) await db.media.create({ data: { id, title: titles[id], type: "VIDEO", userId: owner.id, isHidden: id === "day-hidden", filePath: clip, durationSec: 2, personId: person.id } });
  const image = Buffer.from(await outfits.outfitImage("public", publicOutfit.id));
  for (const [mediaId, brand, status] of [["day-b", "미우미우", "confirmed"], ["day-b", "", "unknown"], ["day-hidden", "숨김 브랜드", "estimated"], ["day-other", "다른 날 브랜드", "estimated"]]) {
    const saved = await outfits.saveOutfitCapture(mediaId, 0.5, image);
    await outfits.updateOutfit(mediaId, saved.id, { ...EMPTY_OUTFIT, brand, product: "니트", status, sourceUrl: status === "confirmed" ? "https://example.com/src" : "" });
  }
  const items = await outfits.relatedOutfitItems({ id: "day-a", personId: person.id }, "2025-07-04", owner);
  assert.deepEqual(items.map(item => [item.origin, item.brand, item.verified, item.sourceUrl]), [["related", "미우미우", true, "https://example.com/src"]]);
  assert.match(items[0].imageUrl, /^\/api\/media\/day-b\/outfits\//);
  const secret = await outfits.relatedOutfitItems({ id: "day-a", personId: person.id }, "2025-07-04", { ...owner, secretMode: true });
  assert.deepEqual(secret.map(item => item.brand), ["미우미우", "숨김 브랜드"]);
  assert.deepEqual(await outfits.relatedOutfitItems({ id: "day-a", personId: person.id }, null, owner), []);
});

test("Google 검색 그라운딩이 거절되어도 하루 Gemini 차단을 걸지 않고 검색 없이 분석한다", async t => {
  t.after(() => { for (const key of ["GEMINI_API_KEY", "GEMINI_SEARCH_GROUNDING"]) delete process.env[key]; });
  Object.assign(process.env, { GEMINI_API_KEY: "test-key", GEMINI_SEARCH_GROUNDING: "on" });
  const { suggestOutfitInfo } = load("lib/outfit-analysis.ts");
  const { buildOutfitContext } = load("lib/outfit-search.ts");
  const bodies = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    return body.tools ? new Response("", { status: 429 }) : gemini(described(), options);
  };
  const blockedBefore = blocked.length;
  const result = await suggestOutfitInfo(new Uint8Array([1]), buildOutfitContext("예지 250704 워터밤", "예지", null));
  assert.equal(blocked.length, blockedBefore);
  assert.deepEqual(bodies.map(body => Boolean(body.tools)), [true, false]);
  assert.equal(result.description, "파란 재킷이 보입니다."); assert.equal(result.brand, "");
  // 거절 사실은 안내 줄에 섞지 않고 편집 화면 경고(searchWarning)로 따로 준다
  assert.match(result.searchWarning, /Google 검색 없이.*결제/);
  assert.doesNotMatch(result.notices.join(" "), /Google 검색 없이/);
  // 한 번 거절되면 그날은 Google 검색을 다시 시도하지 않는다 (다른 사진이어도 거절 호출이 반복되지 않음)
  const next = await suggestOutfitInfo(new Uint8Array([2]), buildOutfitContext("예지 250704 워터밤", "예지", null));
  assert.deepEqual(bodies.map(body => Boolean(body.tools)), [true, false, false]);
  assert.match(next.searchWarning, /다시 시도하지 않았습니다/);
  assert.equal(load("lib/outfit-analysis.ts").outfitAnalysisStatus().sourceConfigured, false);
});

test("Vision 호출도 명시한 일일 한도를 동시 요청·서버 모듈 재로드로 우회할 수 없다", async t => {
  const before = process.env.OUTFIT_VISION_DAILY_LIMIT;
  t.after(() => { if (before === undefined) delete process.env.OUTFIT_VISION_DAILY_LIMIT; else process.env.OUTFIT_VISION_DAILY_LIMIT = before; });
  const quota = load("lib/discovery-quota.ts");
  delete process.env.OUTFIT_VISION_DAILY_LIMIT;
  await assert.rejects(quota.reserveDiscoveryQuota("vision"), /한도/);
  process.env.OUTFIT_VISION_DAILY_LIMIT = "1";
  const attempts = await Promise.allSettled([quota.reserveDiscoveryQuota("vision"), quota.reserveDiscoveryQuota("vision"), quota.reserveDiscoveryQuota("vision")]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  const reloaded = modules({ "@/lib/prisma": { prisma: db } })("lib/discovery-quota.ts");
  await assert.rejects(reloaded.reserveDiscoveryQuota("vision"), /한도/);
});

test("인물 영역과 제품 착용자 참조를 검증하며 미지정인 기존 제품을 유지한다", () => {
  const shared = load("lib/outfits-shared.ts");
  const person = shared.newOutfitPerson(0);
  assert.deepEqual(shared.parseOutfitPeople([person]), [person]);
  assert.throws(() => shared.parseOutfitPeople([person, person]), /ID/);
  for (const bounds of [{ x: -.1, y: 0, width: .5, height: .5 }, { x: .8, y: 0, width: .5, height: .5 }, { x: 0, y: 0, width: NaN, height: 1 }]) {
    assert.throws(() => shared.parseOutfitPeople([{ ...person, bounds }]), /영역/);
  }
  assert.throws(() => shared.parseOutfitPeople([{ ...person, confirmed: true }]), /이름/);
  const product = { ...shared.newOutfitProduct(), wearerId: "missing" };
  assert.throws(() => shared.parseOutfitFields({ ...shared.EMPTY_OUTFIT, people: [person], products: [product] }), /태그/);
  assert.equal(shared.parseOutfitFields({ ...shared.EMPTY_OUTFIT, people: [person], products: [shared.newOutfitProduct()] }).products[0].wearerId, undefined);
});

test("인물 두 명이 같은 제품을 입어도 별도 저장하고 착용자 변경 시 이전 근거를 해제한다", async t => {
  const shared = load("lib/outfits-shared.ts");
  const store = load("lib/media-outfits.ts");
  const outfit = await store.saveOutfitCapture("public", 1.2, await store.outfitImage("public", publicOutfit.id));
  t.after(() => store.deleteOutfit("public", outfit.id));
  const people = ["카리나", "윈터"].map((name, i) => ({ ...shared.newOutfitPerson(i), name, confirmed: true, bounds: { x: i * .5, y: 0, width: .5, height: 1 } }));
  const products = people.map(person => ({ ...shared.newOutfitProduct(), wearerId: person.id, wearerConfirmed: true, brand: "Brand", product: "Top", status: "confirmed", sourceUrl: "https://example.com/top", evidence: `${person.name} 착용 원문`, sourceTitle: "무대 출처" }));
  const saved = await store.updateOutfit("public", outfit.id, shared.withOutfitProducts({ ...shared.EMPTY_OUTFIT, people }, products));
  assert.equal(saved.people.length, 2);
  assert.equal(saved.products.length, 2);
  assert.notEqual(saved.products[0].wearerId, saved.products[1].wearerId);
  const changed = await store.updateOutfit("public", outfit.id, { ...saved, products: saved.products.map((product, i) => i ? product : { ...product, wearerId: people[1].id }) });
  assert.equal(changed.products[0].status, "estimated");
  assert.equal(changed.products[0].wearerConfirmed, false);
  assert.equal(changed.products[0].evidence, undefined);
  assert.equal(changed.status, "estimated");
  assert.equal(changed.products[1].status, "confirmed");
  await assert.rejects(() => store.updateOutfit("public", outfit.id, { ...changed, people: [] }), /태그/);
  const renamed = await store.updateOutfit("public", outfit.id, { ...changed, people: people.map((person, i) => i ? { ...person, name: "다른 인물" } : person) });
  assert.equal(renamed.products[1].status, "estimated");
  assert.equal(renamed.products[1].wearerConfirmed, false);
  assert.equal((await store.getOutfits("public")).find(row => row.id === outfit.id).people[1].name, "다른 인물");
});

test("인물별 출처 검증·자동 채우기는 다른 착용자의 후보와 별칭을 섞지 않는다", () => {
  const shared = load("lib/outfits-shared.ts");
  const analysis = load("lib/outfit-analysis.ts");
  const search = load("lib/outfit-search.ts");
  const product = { ...shared.newOutfitProduct(), wearerId: "karina" };
  const item = { origin: "web", category: product.category, garmentId: product.id, wearerId: "winter", brand: "Brand", product: "Top", verified: true, evidence: "원문", sourceUrl: "https://example.com" };
  assert.equal(analysis.applyVerifiedItems([product], [item])[0].brand, "");
  assert.equal(analysis.applyVerifiedItems([product], [{ ...item, wearerId: "karina" }])[0].brand, "Brand");
  const terms = search.matchTerms({ title: "카리나 윈터 WATERBOMB 260809", people: ["카리나"], date: "2026-08-09", wearerId: "karina" }, ["윈터"], ["WATERBOMB"]);
  assert.deepEqual(terms.people, ["카리나"]);
  const evidence = "윈터는 WATERBOMB 2026에서 Brand Top을 착용했다.";
  assert.equal(search.verifyItems([{ category: "상의", brand: "Brand", product: "Top", evidence }], [{ url: "https://example.com", title: "WATERBOMB 2026", text: evidence }], terms)[0].verified, false);
  const draft = { ...shared.EMPTY_OUTFIT, people: [{ ...shared.newOutfitPerson(0), id: "karina" }], products: [product] };
  const filled = shared.fillOutfitDraft(draft, { ...shared.emptySuggestions(), products: [{ ...product, wearerId: "winter", brand: "Brand", product: "Top", evidence: "원문" }] });
  assert.equal(filled.products[0].brand, "");
});

test("선택한 인물만 잘라 분석하고 다른 인물의 제품·이름은 전송하지 않는다", async t => {
  const shared = load("lib/outfits-shared.ts");
  const route = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  const store = load("lib/media-outfits.ts");
  const before = await store.getOutfits("public");
  const people = ["카리나", "윈터"].map((name, i) => ({ ...shared.newOutfitPerson(i), name, confirmed: true, bounds: { x: i * .5, y: 0, width: .5, height: 1 } }));
  const products = people.map(person => ({ ...shared.newOutfitProduct(), wearerId: person.id, product: `${person.name} 상의` }));
  process.env.GEMINI_API_KEY = "test";
  delete process.env.GOOGLE_VISION_API_KEY; delete process.env.NAVER_CLIENT_ID; delete process.env.GEMINI_SEARCH_GROUNDING;
  user = owner;
  let calls = 0;
  global.fetch = async (url, options) => {
    calls++;
    const contents = JSON.parse(options.body).contents[0].parts;
    assert.match(contents[0].text, /카리나/);
    assert.doesNotMatch(contents[0].text, /윈터/);
    const cropped = Buffer.from(contents[1].inlineData.data, "base64");
    const raw = execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-threads", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: cropped });
    assert.equal(raw.length, 160 * 180 * 3);
    return gemini(described({ garments: [{ id: products[0].id, category: "상의", product: "흰 상의", description: "흰색", color: "화이트" }] }), options);
  };
  t.after(() => { global.fetch = originalFetch; });
  const invalid = await route.POST(request({ action: "description", people, products }), params());
  assert.equal(invalid.status, 400);
  assert.equal(calls, 0);
  const response = await route.POST(request({ action: "description", people, products, wearerId: people[0].id }), params());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].id, products[0].id);
  assert.equal(result.products[0].wearerId, people[0].id);
  assert.equal(result.products[0].wearerConfirmed, undefined);
  assert.equal(calls, 1);
  assert.deepEqual(await store.getOutfits("public"), before);
});

test("제품 확대는 원본 해상도에서 먼저 잘라 저장 사진보다 많은 디테일을 보존한다", async () => {
  const capture = load("lib/outfit-capture.ts");
  const high = path.join(tempDir, "detail.mp4");
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=1920x1080:d=1", "-c:v", "libx264", "-threads", "1", high]);
  const bounds = { x: .25, y: .25, width: .5, height: .5 };
  const originalDetail = await capture.captureOutfitDetail(high, .1, bounds);
  const storedDetail = await capture.cropOutfitPerson(await capture.captureOutfitFrame(high, .1), bounds);
  const pixels = image => execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-threads", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: image, maxBuffer: 4 * 1024 * 1024 }).length;
  assert.equal(pixels(originalDetail), 960 * 540 * 3);
  assert.equal(pixels(storedDetail), 640 * 360 * 3);
});

test("제품별 확대·보조 장면만 전송하고 부족한 사진 요청과 기존 상품 정보를 보존한다", async t => {
  const shared = load("lib/outfits-shared.ts"), store = load("lib/media-outfits.ts");
  const route = load("app/api/media/[id]/outfits/[outfitId]/analyze/route.ts");
  const reference = await store.saveOutfitCapture("public", 1.1, await store.outfitImage("public", publicOutfit.id));
  t.after(async () => { global.fetch = originalFetch; await store.deleteOutfit("public", reference.id); });
  const people = ["카리나", "윈터"].map((name, i) => ({ ...shared.newOutfitPerson(i), name, confirmed: true, bounds: { x: i * .5, y: 0, width: .5, height: 1 } }));
  const product = { ...shared.newOutfitProduct(), wearerId: people[0].id, brand: "ManualBrand", product: "ManualTop", sourceUrl: "https://example.com/top", status: "confirmed", commerce: "affiliate", advertiser: "ManualShop", shopUrl: "https://example.com/shop", detailBounds: { x: .1, y: .1, width: .3, height: .4 } };
  const products = [product, { ...shared.newOutfitProduct(), wearerId: people[1].id, product: "윈터 상의" }];
  Object.assign(process.env, { GEMINI_API_KEY: "test", NAVER_CLIENT_ID: "test", NAVER_CLIENT_SECRET: "test", GOOGLE_VISION_API_KEY: "test", GEMINI_SEARCH_GROUNDING: "on" });
  t.after(() => { for (const key of ["NAVER_CLIENT_ID", "NAVER_CLIENT_SECRET", "GOOGLE_VISION_API_KEY", "GEMINI_SEARCH_GROUNDING"]) delete process.env[key]; });
  user = owner;
  let calls = 0;
  global.fetch = async (url, options) => {
    calls++;
    assert.match(String(url), /generativelanguage/);
    const parts = JSON.parse(options.body).contents[0].parts;
    assert.equal(parts.length, 3);
    assert.match(parts[0].text, /카리나/); assert.doesNotMatch(parts[0].text, /윈터/);
    assert.equal(slotsIn(options).length, 1);
    for (const part of parts.slice(1)) {
      const bytes = Buffer.from(part.inlineData.data, "base64");
      const raw = execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-threads", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: bytes });
      assert.equal(raw.length, 96 * 72 * 3);
    }
    return gemini({ description: "검은 지퍼와 은색 버클", product: "다른 상품명", color: "블랙", quality: "추가 사진 필요", requests: ["앞면 로고가 선명한 정면 사진"], searchQuery: "카리나 은색 버클 지퍼 상의", queries: [], aliases: [], eventNames: [] });
  };
  const before = await store.getOutfits("public");
  const body = { action: "detail", people, products, wearerId: people[0].id, productId: product.id, references: [{ outfitId: reference.id, bounds: product.detailBounds }] };
  for (const invalid of [
    { ...body, products: [{ ...product, detailBounds: { x: .6, y: 0, width: .2, height: .4 } }] },
    { ...body, productId: products[1].id },
    { ...body, references: [{ outfitId: hiddenOutfit.id, bounds: product.detailBounds }] },
    { ...body, references: [body.references[0], body.references[0]] },
    { ...body, references: [{ outfitId: reference.id, bounds: { x: 0, y: 0, width: Infinity, height: 1 } }] },
  ]) assert.equal((await route.POST(request(invalid), params())).status, 400);
  assert.equal(calls, 0);
  const response = await route.POST(request(body), params());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(calls, 1); // 사진이 부족하면 추가 검색 호출·브랜드 추정을 하지 않는다.
  assert.equal(result.products.length, 1);
  const incoming = result.products[0];
  assert.equal(incoming.product, "ManualTop"); assert.equal(incoming.brand, "ManualBrand");
  assert.equal(incoming.status, "confirmed"); assert.equal(incoming.commerce, "affiliate");
  assert.match(incoming.photoRequests, /정면 사진/); assert.equal(incoming.description, "검은 지퍼와 은색 버클");
  assert.deepEqual(shared.parseOutfitProducts([incoming])[0], incoming);
  assert.deepEqual(await store.getOutfits("public"), before);
  assert.deepEqual(result.items, []);
  const saved = await store.updateOutfit("public", reference.id, shared.withOutfitProducts({ ...shared.EMPTY_OUTFIT, people }, [incoming]));
  assert.deepEqual(saved.products[0].detailBounds, product.detailBounds);
  assert.equal(saved.products[0].photoRequests, incoming.photoRequests);
  const changed = await store.updateOutfit("public", reference.id, { ...saved, products: [{ ...saved.products[0], detailBounds: { x: .1, y: .1, width: .2, height: .4 } }] });
  assert.equal(changed.products[0].status, "estimated");
  const reset = shared.resetWearerEvidence(saved.products[0]);
  assert.equal(reset.detailBounds, undefined); assert.equal(reset.photoRequests, "");
});

test("판별 가능한 제품은 특징 검색어를 반환하고 검색 미연결 사실을 알린다", async t => {
  const shared = load("lib/outfits-shared.ts"), analysis = load("lib/outfit-analysis.ts");
  process.env.GEMINI_API_KEY = "test";
  for (const key of ["NAVER_CLIENT_ID", "NAVER_CLIENT_SECRET", "GOOGLE_VISION_API_KEY", "GEMINI_SEARCH_GROUNDING"]) delete process.env[key];
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => gemini({ description: "은색 버클 두 개", product: "블랙 버클 부츠", color: "블랙", quality: "판별 가능", requests: [], searchQuery: "카리나 블랙 은색 버클 부츠", queries: ["카리나 버클 부츠 착장"], aliases: [], eventNames: [] });
  const product = { ...shared.newOutfitProduct("신발"), wearerId: "karina" };
  const result = await analysis.inspectOutfitProduct([new Uint8Array([1])], { title: "카리나 무대", people: ["카리나"], date: null, wearerId: "karina" }, product);
  assert.equal(result.products[0].photoRequests, "판별 가능");
  assert.equal(result.products[0].brand, ""); assert.equal(result.products[0].wearerId, "karina");
  assert.match(result.searchQuery, /버클/); assert.match(result.notices.join(" "), /연결되지/);
  await assert.rejects(() => analysis.inspectOutfitProduct([], {}, product), /사진/);
});

test("제품 사진 WebP 직접 주소·마크다운 링크·가격을 저장하고 실패한 제품 번호를 안내한다", async () => {
  const shared = load("lib/outfits-shared.ts");
  const url = "https://img.ltwebstatic.com/v4/j/pi/2025/07/12/28/1752301968358f62e4861549e26fdd965a8b47af06_thumbnail_1074x.webp";
  user = owner;
  const product = { ...shared.newOutfitProduct(), imageUrl: `[${url}](${url})`, price: "8,72 £", product: "테스트 제품" };
  const route = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  const response = await route.PATCH(request({ ...shared.EMPTY_OUTFIT, products: [product] }, "PATCH"), params());
  assert.equal(response.status, 200);
  const saved = (await response.json()).outfit.products[0];
  assert.equal(saved.imageUrl, url); assert.equal(saved.price, "8,72 £");
  assert.throws(() => shared.parseOutfitFields({ ...shared.EMPTY_OUTFIT, products: [product, { ...product, id: "invalid-product", imageUrl: "not a link" }] }), /2번 제품.*사진/);
  assert.throws(() => shared.parseOutfitFields(shared.withOutfitProducts(shared.EMPTY_OUTFIT, [{ ...product, status: "confirmed", brand: "" }])), /1번 제품.*브랜드/);
});

test("제품 파일 첨부: 실제 이미지 저장·재조회, 접근 권한, 잘못된 파일·크기·ID 검사", async () => {
  const route = load("app/api/media/[id]/outfits/[outfitId]/products/[productId]/image/route.ts");
  const images = load("lib/outfit-product-images.ts"), shared = load("lib/outfits-shared.ts");
  const image = Buffer.from(await load("lib/media-outfits.ts").outfitImage("public", publicOutfit.id));
  const context = (id = "public", productId = "photo-product") => ({ params: Promise.resolve({ id, outfitId: publicOutfit.id, productId }) });
  const upload = (bytes = image, filename = "product.jpg") => {
    const form = new FormData(); form.set("image", new File([bytes], filename, { type: "image/jpeg" }));
    return new Request("http://local/image", { method: "POST", body: form });
  };
  user = null;
  assert.equal((await route.POST(upload(), context())).status, 401);
  user = other;
  assert.equal((await route.POST(upload(), context())).status, 403);
  user = owner;
  assert.equal((await route.POST(upload(Buffer.from('<svg>not an image</svg>')), context())).status, 400);
  assert.equal((await route.POST(upload(Buffer.alloc(shared.MAX_PRODUCT_IMAGE_BYTES + 1)), context())).status, 400);
  assert.equal((await route.POST(upload(), context("public", "../bad"))).status, 400);
  const response = await route.POST(upload(), context());
  assert.equal(response.status, 200);
  const { imageUrl } = await response.json();
  const product = { ...shared.newOutfitProduct(), id: "photo-product", product: "첨부 사진 제품", imageUrl };
  const save = await load("app/api/media/[id]/outfits/[outfitId]/route.ts").PATCH(request({ ...shared.EMPTY_OUTFIT, products: [product] }, "PATCH"), params());
  assert.equal(save.status, 200);
  assert.equal((await save.json()).outfit.products[0].imageUrl, imageUrl);
  user = null;
  const downloaded = await route.GET(request({}), context());
  assert.equal(downloaded.status, 200); assert.equal(downloaded.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), image);
  assert.equal(await images.getProductImage("foreign", publicOutfit.id, "photo-product"), null);
  assert.equal(downloaded.headers.get("cache-control"), "private, no-store");

  const destination = path.join(tempDir, "product-photo-snapshot.db");
  await copyLocalLibrary({ root: tempDir, databaseUrl: `file:${path.join(tempDir, "test.db")}`, destination, snapshotOnly: true });
  const snapshot = new PrismaClient({ datasources: { db: { url: `file:${destination.replaceAll("\\", "/")}` } } });
  try {
    const rows = await snapshot.$queryRawUnsafe('SELECT image FROM "OutfitProductImage" WHERE "outfitId" = ? AND "productId" = ?', publicOutfit.id, "photo-product");
    assert.deepEqual(Buffer.from(rows[0].image), image);
  } finally { await snapshot.$disconnect(); }
  user = owner;
  await load("lib/media-outfits.ts").updateOutfit("public", publicOutfit.id, { ...shared.EMPTY_OUTFIT, products: [] });
  assert.equal((await route.GET(request({}), context())).status, 404);
});

test("제품 첨부 사진 수를 동시 요청에서도 제한하고 착장 삭제 때 함께 지운다", async () => {
  const outfits = load("lib/media-outfits.ts"), images = load("lib/outfit-product-images.ts");
  const image = Buffer.from(await outfits.outfitImage("hidden", hiddenOutfit.id));
  const attempts = await Promise.allSettled(Array.from({ length: 15 }, (_, index) => images.saveProductImage("hidden", hiddenOutfit.id, `p-${index}`, image)));
  assert.equal(attempts.filter(r => r.status === "fulfilled").length, 12);
  const stored = await db.$queryRawUnsafe('SELECT "productId" FROM "OutfitProductImage" WHERE "outfitId" = ?', hiddenOutfit.id);
  await images.saveProductImage("hidden", hiddenOutfit.id, stored[0].productId, image);
  assert.equal((await images.getProductImage("hidden", hiddenOutfit.id, stored[0].productId)).contentType, "image/jpeg");
});

test("동시 저장 제한·사진 포함 SQLite 스냅샷·영상 삭제 후 사진 정리를 확인한다", async () => {
  const outfits = load("lib/media-outfits.ts");
  const image = Buffer.from(await outfits.outfitImage("public", publicOutfit.id));
  const attempts = await Promise.allSettled(Array.from({ length: 16 }, () => outfits.saveOutfitCapture("public", 0.7, image)));
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 10);
  assert.equal((await outfits.getOutfits("public")).length, 12);
  const destination = path.join(tempDir, "snapshot.db");
  await copyLocalLibrary({ root: tempDir, databaseUrl: `file:${path.join(tempDir, "test.db")}`, destination, snapshotOnly: true });
  const snapshot = new PrismaClient({ datasources: { db: { url: `file:${destination.replaceAll("\\", "/")}` } } });
  try {
    const bytes = await snapshot.$queryRawUnsafe('SELECT image FROM "MediaOutfit" WHERE id = ?', publicOutfit.id);
    assert.deepEqual(Buffer.from(bytes[0].image), image);
    assert.equal(await snapshot.media.count(), 3);
  } finally { await snapshot.$disconnect(); }
  user = { ...owner, secretMode: true };
  const photoApi = load("app/api/media/[id]/outfits/[outfitId]/route.ts");
  assert.equal((await photoApi.DELETE(request({}), params("hidden", hiddenOutfit.id))).status, 200);
  assert.equal(await outfits.outfitImage("hidden", hiddenOutfit.id), null);
  assert.deepEqual(await db.$queryRawUnsafe('SELECT * FROM "OutfitProductImage" WHERE "outfitId" = ?', hiddenOutfit.id), []);
  await db.media.delete({ where: { id: "public" } });
  assert.equal((await outfits.getOutfits("public")).length, 0);
  assert.ok(fs.existsSync(clip));
});
