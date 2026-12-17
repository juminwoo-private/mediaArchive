const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const sharp = require("sharp");
const bin = require("ffmpeg-static");
const { execFileSync } = require("node:child_process");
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
