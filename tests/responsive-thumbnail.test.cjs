const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { modules } = require("./helpers.cjs");

async function fixture(width, height) {
  // A detailed image makes the byte savings measurable without external assets.
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 113 + Math.floor(i / 71) * 39) % 256;
  return sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

test("local thumbnail markup offers limited same-origin widths and external thumbnails retain their URL", () => {
  const Thumbnail = modules()("components/ResponsiveThumbnail.tsx").default;
  const render = props => renderToStaticMarkup(createElement(Thumbnail, { alt: "", ...props }));
  const local = "/api/stream?id=clip&type=thumb&v=abc";
  const html = render({ src: local, sizes: "(max-width: 768px) 50vw, 208px" });
  assert.match(html, /srcSet="[^\"]*width=96 96w[^\"]*width=1280 1280w/i);
  assert.match(html, /sizes="\(max-width: 768px\) 50vw, 208px"/);
  assert.match(html, /loading="lazy"/);
  assert.doesNotMatch(html, /\/_next\/image/);
  const density = render({ src: local, densityVariants: true });
  assert.match(density, /<picture>/);
  assert.match(density, /width=160&amp;dpr=1 1x.*width=320&amp;dpr=2 2x/);
  const external = render({ src: "https://external.example/photo.jpg", sizes: "112px" });
  assert.match(external, /src="https:\/\/external.example\/photo.jpg"/);
  assert.doesNotMatch(external, /width=|\/_next\/image/);
});

test("quality inspection ignores intentionally reduced density variants and still upgrades truly small originals", t => {
  let requests = 0;
  const originalImage = global.Image;
  global.Image = function () { requests++; };
  t.after(() => { if (originalImage) global.Image = originalImage; else delete global.Image; });
  const { useQualityCover } = modules({ react: { useState: () => [undefined, () => {}] } })("lib/use-quality-cover.ts");
  const original = "/api/stream?id=clip&type=thumb&v=abc";
  const { inspectCover } = useQualityCover("clip", original, false);
  const currentSrc = `http://local${original}&width=320&dpr=2`;
  inspectCover({ currentSrc, naturalWidth: 160, naturalHeight: 90 });
  assert.equal(requests, 0);
  inspectCover({ currentSrc, naturalWidth: 60, naturalHeight: 45 });
  assert.equal(requests, 1);
  inspectCover({ currentSrc, naturalWidth: 240, naturalHeight: 135 });
  assert.equal(requests, 2);
  inspectCover({ currentSrc: `http://local${original}`, naturalWidth: 200, naturalHeight: 100 });
  assert.equal(requests, 3);
});

test("stream thumbnail resizing retains path validation, privacy, original fallback and conditional revalidation", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "responsive-thumb-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "thumb.jpg");
  const original = await fixture(1280, 720);
  fs.writeFileSync(file, original);
  const resizeApi = modules()("lib/resize-thumbnail.ts");
  let resizes = 0;
  let isHidden = false;
  let allowed = true;
  const { GET } = modules({
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => null }, media: { findFirst: async () => ({ id: "clip", title: "clip", thumbnailPath: file, filePath: "", isHidden }) } } },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}), trashMediaWhere: () => ({}) },
    "@/lib/media-files": { resolveMediaPath: p => p },
    "@/lib/media-storage": { STORAGE_OFFLINE_HINT: "", STORAGE_OFFLINE_MESSAGE: "", isNetworkPath: () => false },
    "@/lib/allowed-paths": { inspectAllowedMediaPath: async () => async target => allowed ? { kind: "available", path: target } : { kind: "forbidden" } },
    "@/lib/resize-thumbnail": { ...resizeApi, resizeThumbnail(...args) { resizes++; return resizeApi.resizeThumbnail(...args); } },
  })("app/api/stream/route.ts");
  const request = (query = "", etag) => GET(new Request(`http://local/api/stream?id=clip&type=thumb&v=abc${query}`, {
    headers: etag ? { "If-None-Match": etag } : {},
  }));
  const full = await request();
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), original);
  const reduced = await request("&width=320", full.headers.get("etag"));
  assert.equal(reduced.status, 200);
  assert.equal(reduced.headers.get("content-type"), "image/webp");
  assert.equal(reduced.headers.get("cache-control"), "private, no-cache");
  assert.notEqual(reduced.headers.get("etag"), full.headers.get("etag"));
  const data = Buffer.from(await reduced.arrayBuffer());
  const metadata = await sharp(data).metadata();
  assert.deepEqual([metadata.width, metadata.height], [320, 180]);
  assert.ok(data.length < original.length);
  assert.equal(resizes, 1);
  assert.equal((await request("&width=320", reduced.headers.get("etag"))).status, 304);
  assert.equal(resizes, 1);
  assert.equal((await request("&width=640", reduced.headers.get("etag"))).status, 200);
  const invalid = await request("&width=999999");
  assert.deepEqual(Buffer.from(await invalid.arrayBuffer()), original);

  isHidden = true;
  const hidden = await request("&width=320", reduced.headers.get("etag"));
  assert.equal(hidden.status, 200);
  assert.equal(hidden.headers.get("cache-control"), "private, no-store");
  assert.equal(hidden.headers.get("etag"), null);
  allowed = false;
  const forbidden = await request("&width=320");
  assert.equal(forbidden.status, 404);
  allowed = true;
  isHidden = false;

  const small = await fixture(240, 135);
  fs.writeFileSync(file, small);
  assert.deepEqual(Buffer.from(await (await request("&width=320")).arrayBuffer()), small);
  assert.deepEqual(Buffer.from(await (await request("&width=160&dpr=1")).arrayBuffer()), small);
  const unreadable = Buffer.from("not an image");
  fs.writeFileSync(file, unreadable);
  assert.deepEqual(Buffer.from(await (await request("&width=320")).arrayBuffer()), unreadable);
});

test("generated cover variants shrink the payload and return 304 before repeating image processing", async () => {
  const image = await fixture(960, 540);
  const resizeApi = modules()("lib/resize-thumbnail.ts");
  let resizes = 0;
  let isHidden = false;
  const { GET } = modules({
    "@/lib/generate-media-cover": { generateMediaCover: async () => image },
    "@/lib/prisma": { prisma: { media: { findFirst: async () => ({ filePath: "unused", isHidden }) } } },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/resize-thumbnail": { ...resizeApi, resizeThumbnail(...args) { resizes++; return resizeApi.resizeThumbnail(...args); } },
  })("app/api/quality-cover/route.ts");
  const request = (width, etag) => GET(new Request(`http://local/api/quality-cover?id=clip${width ? `&width=${width}` : ""}`, {
    headers: etag ? { "If-None-Match": etag } : {},
  }));
  const original = await request();
  const small = await request(160, original.headers.get("etag"));
  assert.equal(small.status, 200);
  assert.equal(small.headers.get("content-type"), "image/webp");
  const data = Buffer.from(await small.arrayBuffer());
  assert.ok(data.length < image.length);
  assert.equal((await sharp(data).metadata()).width, 160);
  assert.equal((await request(160, small.headers.get("etag"))).status, 304);
  assert.equal(resizes, 1);
  assert.equal((await request(320, small.headers.get("etag"))).status, 200);
  isHidden = true;
  const hidden = await request(160, small.headers.get("etag"));
  assert.equal(hidden.status, 200);
  assert.equal(hidden.headers.get("cache-control"), "private, no-store");
});

test("profile and lookbook photos offer reduced widths while other addresses keep the original", () => {
  const { responsiveThumbnailUrl, responsiveSrcSet } = modules()("lib/thumbnail-width.ts");
  assert.equal(responsiveThumbnailUrl("/api/persons/p1/image?v=abc", 256), "/api/persons/p1/image?v=abc&width=256");
  assert.equal(responsiveThumbnailUrl("/api/media/m1/outfits/o1", 160), "/api/media/m1/outfits/o1?width=160");
  assert.match(responsiveSrcSet("/api/media/m1/outfits/o1"), /width=96 96w.*width=1280 1280w/);
  for (const src of ["https://external.example/photo.jpg", "/api/media/m1/outfits/o1/products/x/image", "/api/stream?id=clip&type=video", "/themes/mark.svg"]) {
    assert.equal(responsiveThumbnailUrl(src, 256), null);
    assert.equal(responsiveSrcSet(src), undefined);
  }
});

test("profile photo route shrinks on request and separates the cache tag by width", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "person-photo-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.mkdirSync(path.join(directory, "persons"));
  const file = path.join(directory, "persons", "p1.jpg");
  const original = await fixture(1000, 1000);
  fs.writeFileSync(file, original);
  const { GET } = modules({
    "@/lib/prisma": { prisma: { person: { findUnique: async () => ({ profileImage: file }) } } },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "admin" }), isAdmin: () => true },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: directory, PERSON_IMAGE_FORMATS: [{ ext: ".jpg", type: "image/jpeg" }], resolveMediaPath: p => p },
  })("app/api/persons/[id]/image/route.ts");
  const request = (query, etag) => GET(new Request(`http://local/api/persons/p1/image?v=abc${query}`, { headers: etag ? { "If-None-Match": etag } : {} }),
    { params: Promise.resolve({ id: "p1" }) });
  const full = await request("");
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), original);
  assert.equal(full.headers.get("content-type"), "image/jpeg");
  const small = await request("&width=96", full.headers.get("etag"));
  assert.equal(small.status, 200);
  assert.equal(small.headers.get("content-type"), "image/webp");
  assert.equal((await sharp(Buffer.from(await small.arrayBuffer())).metadata()).width, 96);
  assert.equal((await request("&width=96", small.headers.get("etag"))).status, 304);
  assert.deepEqual(Buffer.from(await (await request("&width=77")).arrayBuffer()), original);
});

test("lookbook photo route shrinks on request and never becomes cacheable", async () => {
  const original = await fixture(1280, 720);
  const { GET } = modules({
    "@/lib/outfit-api": { ...modules({ "@/lib/prisma": { prisma: {} }, "@/lib/api-auth": {}, "@/lib/media-visibility": {} })("lib/outfit-api.ts"), outfitAccess: async () => ({}) },
    "@/lib/media-outfits": { outfitImage: async () => new Uint8Array(original) },
    "@/lib/outfits-shared": {},
    "@/lib/api-auth": { notFound: () => new Response(null, { status: 404 }) },
  })("app/api/media/[id]/outfits/[outfitId]/route.ts");
  const request = query => GET(new Request(`http://local/api/media/m1/outfits/o1${query}`), { params: Promise.resolve({ id: "m1", outfitId: "o1" }) });
  const full = await request("");
  assert.equal(full.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), original);
  const small = await request("?width=256");
  assert.equal(small.headers.get("content-type"), "image/webp");
  assert.equal(small.headers.get("cache-control"), "private, no-store");
  assert.equal((await sharp(Buffer.from(await small.arrayBuffer())).metadata()).width, 256);
});

test("saving an image loads every Pretendard piece, or only the pieces for given text, and survives a failure", async t => {
  const loaded = [];
  const face = (family, fail) => ({ family, load: async () => { loaded.push(family); if (fail) throw new Error("offline"); } });
  const fonts = [face("Pretendard Variable"), face('"Pretendard Variable"', true), face("Gaegu")];
  fonts.ready = Promise.resolve();
  const previous = global.document;
  global.document = { fonts };
  t.after(() => { global.document = previous; });
  await modules()("lib/canvas-fonts.ts").loadCanvasFonts();
  assert.equal(loaded.length, 2);
  const asked = [];
  fonts.load = async (font, text) => { asked.push([font, text]); throw new Error("offline"); };
  await modules()("lib/canvas-fonts.ts").loadCanvasFonts("무대");
  assert.deepEqual(asked, [['400 16px "Pretendard Variable"', "무대"]]);
  assert.equal(loaded.length, 2);
});
