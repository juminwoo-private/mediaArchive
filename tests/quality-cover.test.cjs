const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const sharp = require("sharp");
const bin = require("ffmpeg-static");
const { execFileSync } = require("node:child_process");
const { modules } = require("./helpers.cjs");
const load = new Function("exports", "require", ts.transpileModule(fs.readFileSync(path.join(__dirname,"../lib/quality-cover.ts"),"utf8"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText);
const api = {};
load(api, require);

test("cover cache coalesces duplicate requests, serializes reads and remembers failures", async () => {
  let count = 0, active = 0;
  const read = async () => {
    assert.equal(++active, 1);
    count++;
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    return Buffer.from("cover");
  };
  const results = await Promise.all(["a","b","a"].map(id => api.cachedCover(id, read)));
  assert.equal(count, 2);
  assert.equal(results[2].toString(), "cover");
  assert.equal(await api.cachedCover("c", async () => { throw Error("offline"); }), null);
  assert.equal(await api.cachedCover("c", read), null);
  assert.equal((await api.cachedCover("c", read, true)).toString(), "cover");
  assert.equal(count, 3);
});

test("cache survives a process restart and changes when the source version changes", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "quality-cover-cache-"));
  const originalCache = globalThis.__archiveCovers;
  const restarted = {};
  try {
    const image = Buffer.from("persisted cover");
    await api.cachedCover("source|old-version", async () => image, false, directory);
    assert.match(fs.readdirSync(directory)[0], /^[a-f\d]{64}\.jpg$/);
    delete globalThis.__archiveCovers;
    load(restarted, require);
    assert.deepEqual(await restarted.cachedCover("source|old-version", async () => null, false, directory), image);
    const newer = Buffer.from("new cover");
    assert.deepEqual(await restarted.cachedCover("source|new-version", async () => newer, false, directory), newer);
  } finally {
    globalThis.__archiveCovers = originalCache;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("persisting a cover removes expired and excess entries", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "quality-cover-limit-"));
  try {
    for (let index = 0; index < 256; index++) {
      const file = path.join(directory, `${index.toString(16).padStart(64, "0")}.jpg`);
      fs.writeFileSync(file, "prior cover");
      const yesterday = new Date(Date.now() - 86400000);
      fs.utimesSync(file, yesterday, yesterday);
    }
    const expired = path.join(directory, `${"f".repeat(64)}.jpg`);
    fs.writeFileSync(expired, "expired cover");
    const monthAgo = new Date(Date.now() - 31 * 86400000);
    fs.utimesSync(expired, monthAgo, monthAgo);
    await api.cachedCover("entry-limit", async () => Buffer.from("fresh cover"), false, directory);
    assert.equal(fs.existsSync(expired), false);
    assert.equal(fs.readdirSync(directory).length, 256);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("hidden covers use memory only and hidden downloads skip prewarming", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "private-cover-"));
  const file = path.join(directory, "source.mp4");
  const calls = [];
  let failResolve = false;
  const modules = {
    "@/lib/background-work": {},
    "@/lib/media-files": { resolveMediaPath: value => {
      if (failResolve) throw Error("resolve failed");
      return value;
    } },
    "@/lib/media-storage": { isNetworkPath: () => false, probeFileSystem: work => work },
    "@/lib/downloader": {},
    "@/lib/quality-cover": { cachedCover: (...args) => calls.push(args) },
  };
  const generate = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../lib/generate-media-cover.ts"), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  new Function("exports", "require", code)(generate, name => modules[name] ?? require(name));
  try {
    fs.writeFileSync(file, "source");
    const hidden = { id: "media", filePath: file, durationSec: null, fileSize: null, isHidden: true };
    await generate.prewarmDownloadedCover(hidden);
    assert.equal(calls.length, 0);
    await generate.generateMediaCover(hidden, true);
    assert.equal(calls[0][2], true);
    assert.equal(calls[0][3], undefined);
    await generate.prewarmDownloadedCover({ ...hidden, isHidden: false });
    assert.notEqual(calls[0][0], calls[1][0]);
    assert.equal(typeof calls[1][3], "string");
    failResolve = true;
    await assert.doesNotReject(generate.prewarmDownloadedCover({ ...hidden, isHidden: false }));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("normal requests detect a same-path, same-size source replacement and revalidate browser covers", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "quality-cover-replacement-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "source.mp4");
  const replacement = path.join(directory, "replacement.mp4");
  const timestamp = new Date("2025-01-01T00:00:00Z");
  fs.writeFileSync(file, "original");
  fs.utimesSync(file, timestamp, timestamp);
  const before = fs.statSync(file, { bigint: true });
  const cacheKeys = [];
  let extracts = 0;
  let visible = true;
  let isHidden = false;
  const { GET } = modules({
    "@/lib/background-work": { observeWork: (_id, _label, fn) => fn() },
    "@/lib/media-files": { resolveMediaPath: p => p },
    "@/lib/media-storage": { isNetworkPath: () => false, probeFileSystem: work => work },
    "@/lib/downloader": { findFfmpeg: () => "ffmpeg" },
    "@/lib/quality-cover": {
      cachedCover(key, generate, retry, disk) {
        cacheKeys.push(key);
        assert.equal(Boolean(disk), !isHidden);
        return api.cachedCover(key, generate, retry, disk ? path.join(directory, "cache") : undefined);
      },
      async extractCover(_bin, source) {
        extracts++;
        return fsp.readFile(source);
      },
    },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/prisma": {
      prisma: { media: { findFirst: async () => visible && { filePath: file, fileSize: 8, durationSec: 10, isHidden } } },
    },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
  })("app/api/quality-cover/route.ts");
  const request = etag => GET(new Request("http://local/api/quality-cover?id=replace&v=2", {
    headers: etag ? { "If-None-Match": etag } : {},
  }));

  const first = await request();
  assert.equal(first.status, 200);
  assert.equal(await first.text(), "original");
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  assert.equal(first.headers.get("vary"), "Cookie");
  const oldEtag = first.headers.get("etag");
  assert.ok(oldEtag);
  const unchanged = await request(`"other", W/${oldEtag}`);
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.headers.get("etag"), oldEtag);
  assert.equal(unchanged.headers.get("cache-control"), "private, no-cache");
  assert.equal(await unchanged.text(), "");
  assert.equal(extracts, 1);

  fs.writeFileSync(replacement, "replaced");
  fs.utimesSync(replacement, timestamp, timestamp);
  fs.renameSync(replacement, file);
  const after = fs.statSync(file, { bigint: true });
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeNs, before.mtimeNs);

  const changed = await request(oldEtag);
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), "replaced");
  const newEtag = changed.headers.get("etag");
  assert.ok(newEtag);
  assert.notEqual(newEtag, oldEtag);
  assert.equal(extracts, 2);
  assert.equal(cacheKeys[0], cacheKeys[1]);
  assert.notEqual(cacheKeys[1], cacheKeys[2]);
  assert.equal(fs.readdirSync(path.join(directory, "cache")).length, 2);
  assert.equal((await request(newEtag)).status, 304);
  assert.equal(extracts, 2);

  isHidden = true;
  const hidden = await request(newEtag);
  assert.equal(hidden.status, 200);
  assert.equal(hidden.headers.get("cache-control"), "private, no-store");
  assert.equal(hidden.headers.get("etag"), null);
  assert.equal(await hidden.text(), "replaced");
  assert.equal(fs.readdirSync(path.join(directory, "cache")).length, 2);
  visible = false;
  const missing = await request("*");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "private, no-store");
});

test("timed-out source checks remain deduplicated and count toward the concurrency limit", async () => {
  const finish = [];
  const { generateMediaCover } = modules({
    "@/lib/background-work": {},
    "node:fs/promises": { stat: () => new Promise(resolve => finish.push(resolve)) },
    "@/lib/media-files": { resolveMediaPath: p => p },
    "@/lib/media-storage": { isNetworkPath: () => false, probeFileSystem: () => Promise.resolve(null) },
    "@/lib/downloader": {},
    "@/lib/quality-cover": { cachedCover: () => assert.fail("stat timed out") },
  })("lib/generate-media-cover.ts");
  const media = index => ({ id: `cover-${index}`, filePath: path.join(os.tmpdir(), `source-${index}.mp4`), durationSec: null, fileSize: null, isHidden: false });
  await Promise.all(Array.from({ length: 21 }, (_, i) => generateMediaCover(media(i))));
  assert.equal(finish.length, 20);
  await generateMediaCover(media(0));
  await generateMediaCover(media(20));
  assert.equal(finish.length, 20);

  finish[0]({ isFile: () => false });
  await new Promise(resolve => setImmediate(resolve));
  await generateMediaCover(media(20));
  assert.equal(finish.length, 21);
  for (const resolve of finish) resolve({ isFile: () => false });
});

test("generated covers skip a black opening and preserve portrait proportions", { skip: !bin || !fs.existsSync(bin) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"cover-"));
  try {
    const file = path.join(dir,"세로 영상.mp4");
    execFileSync(bin, ["-loglevel","error","-f","lavfi","-i","testsrc2=s=360x640:r=10:d=4","-vf","drawbox=color=black:t=fill:enable='lt(t,2)'",file], {windowsHide:true});
    const jpeg = await api.extractCover(bin,file,4);
    assert.ok(jpeg);
    const {width,height} = await sharp(jpeg).metadata();
    assert.deepEqual([width,height],[360,640]);
    assert.equal(await api.usableFrame(await sharp(jpeg).blur(30).jpeg().toBuffer()), false);
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
