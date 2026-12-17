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
    "@/lib/media-storage": { STORAGE_OFFLINE_HINT: "", STORAGE_OFFLINE_MESSAGE: "" },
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
