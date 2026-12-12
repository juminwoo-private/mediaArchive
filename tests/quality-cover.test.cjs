const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const sharp = require("sharp");
const bin = require("ffmpeg-static");
const { execFileSync } = require("node:child_process");
const api = {};
new Function("exports", "require", ts.transpileModule(fs.readFileSync(path.join(__dirname,"../lib/quality-cover.ts"),"utf8"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText)(api, require);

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
