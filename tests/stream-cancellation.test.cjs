const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { modules } = require("./helpers.cjs");

test("video stream preserves byte ranges and repeated cancellations release file handles", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-stream-cancel-"));
  const filename = path.join(root, "video.mp4");
  fs.writeFileSync(filename, Buffer.alloc(1024 * 1024, 7));
  const { fileResponseStream } = modules()("lib/file-response-stream.ts");
  try {
    assert.equal((await new Response(fileResponseStream(filename, 2, 5)).arrayBuffer()).byteLength, 4);
    assert.equal((await new Response(fileResponseStream(filename)).arrayBuffer()).byteLength, 1024 * 1024);
    for (let i = 0; i < 100; i++) {
      const reader = fileResponseStream(filename).getReader();
      const reading = reader.read();
      await reader.cancel();
      await reading;
    }
  } finally {
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("본문을 읽지 않는 요청(HEAD·답하기 전에 끊긴 요청)에서는 파일을 열지 않는다", async () => {
  let opened = 0;
  const { fileResponseStream } = modules({ "node:fs/promises": { open: async () => { opened++; return { close: async () => {} }; } } })("lib/file-response-stream.ts");
  new Response(fileResponseStream("video"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opened, 0);
});

test("cancellation while opening a file closes the late handle without emitting a chunk", async () => {
  let opened, closed = 0;
  const { fileResponseStream } = modules({ "node:fs/promises": { open: () => new Promise(resolve => { opened = resolve; }) } })("lib/file-response-stream.ts");
  const reader = fileResponseStream("video").getReader();
  const reading = reader.read();
  await new Promise(resolve => setImmediate(resolve));
  const cancellation = reader.cancel();
  opened({ close: async () => { closed++; }, read: () => { throw new Error("read after cancellation"); } });
  await cancellation;
  assert.deepEqual(await reading, { done: true, value: undefined });
  assert.equal(closed, 1);
});

test("disconnecting the progress stream leaves the registered download active", async () => {
  const job = { id: "job", status: "RUNNING", progress: 25 };
  let kicked = 0;
  const prisma = {
    media: { findFirst: async () => ({ id: "video", sourceUrl: "https://example.com/video" }) },
    downloadJob: { findFirst: async () => job, findUnique: async () => job },
    $transaction: fn => fn(prisma),
  };
  const route = modules({
    "@/lib/prisma": { prisma },
    "@/lib/download-queue": { activeRedownloadWhere: id => ({ mediaId: id }), kickQueue: () => kicked++, isEstimatedDownloadSize: () => false },
    "@/lib/api-auth": { getSessionUser: async () => ({ id: "owner" }), canEditMedia: () => true },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({}) },
  })("app/api/media/[id]/redownload/route.ts");
  const response = await route.POST(new Request("http://local", { method: "POST" }), { params: Promise.resolve({ id: "video" }) });
  const reader = response.body.getReader();
  assert.equal(JSON.parse(new TextDecoder().decode((await reader.read()).value)).progress, 25);
  await reader.cancel();
  assert.equal(kicked, 1);
  assert.equal(job.status, "RUNNING");
});

test("a read completing after cancellation cannot enqueue into the closed controller", async () => {
  let completeRead, closed = 0;
  const { fileResponseStream } = modules({ "node:fs/promises": { open: async () => ({
    read: () => new Promise(resolve => { completeRead = resolve; }),
    close: async () => { closed++; },
  }) } })("lib/file-response-stream.ts");
  const reader = fileResponseStream("video").getReader();
  const reading = reader.read();
  await new Promise(resolve => setImmediate(resolve));
  await reader.cancel();
  completeRead({ bytesRead: 10 });
  assert.deepEqual(await reading, { done: true, value: undefined });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, 1);
});

test("취소한 다운로드는 같은 영상 ID와 날짜의 기존 영상 및 자막을 지우지 않는다", async () => {
  const { EventEmitter } = require("node:events");
  const { promisify } = require("node:util");
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "download-cancel-isolation-"));
  const controller = new AbortController();
  const existing = ["2026-10-01_Stage_720p_demo.mp4", "2026-10-01_Stage_720p_demo.und-import1.vtt"];
  try {
    for (const name of existing) fs.writeFileSync(path.join(root, name), "existing");
    const execFile = () => {};
    execFile[promisify.custom] = async () => ({ stdout: JSON.stringify({ id: "demo", title: "Stage", upload_date: "20261001" }) });
    const spawn = (_exe, args, options) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      const output = args[args.indexOf("-o") + 1];
      const work = path.dirname(output);
      assert.notEqual(work, root);
      assert.equal(path.dirname(work), root);
      fs.writeFileSync(path.join(work, "new.mp3.part"), "incomplete");
      setImmediate(() => { assert.equal(options.signal, controller.signal); controller.abort(); child.emit("error", new Error("aborted")); child.emit("close", 1); });
      return child;
    };
    const { downloadMedia, DownloadCanceledError } = modules({
      child_process: { execFile, spawn },
      "@/lib/prisma": { prisma: { settings: { findUnique: async () => ({ value: root }) } } },
      "@/lib/media-files": { PUBLIC_MEDIA_DIR: root },
      "./missav-resolver": {}, "./media-markers": {}, "ffmpeg-static": null,
    })("lib/downloader.ts");
    await assert.rejects(downloadMedia("https://example.com/video", "audio", { signal: controller.signal }), DownloadCanceledError);
    assert.deepEqual(fs.readdirSync(root).sort(), existing.sort());
    for (const name of existing) assert.equal(fs.readFileSync(path.join(root, name), "utf8"), "existing");
  } finally {
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("분리 다운로드에서 영상 조각만 남으면 결과를 게시하지 않는다", async t => {
  const { EventEmitter } = require("node:events");
  const { promisify } = require("node:util");
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "download-missing-track-"));
  t.after(() => {
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const execFile = () => {};
  execFile[promisify.custom] = async () => ({
    stdout: JSON.stringify({ id: "demo", requested_formats: [{ format_id: "v-main" }, { format_id: "a-main" }] }),
  });
  const spawn = (_exe, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const work = path.dirname(args[args.indexOf("-o") + 1]);
    fs.writeFileSync(path.join(work, "new.fv-main.mp4"), "video only");
    setImmediate(() => child.emit("close", 1));
    return child;
  };
  const { downloadMedia } = modules({
    child_process: { execFile, spawn },
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => ({ value: root }) } } },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: root },
    "./missav-resolver": {}, "./media-markers": {},
  })("lib/downloader.ts");
  await assert.rejects(downloadMedia("https://example.com/video", "best"), /영상과 음성/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("yt-dlp가 저장 공간 부족을 보고하면 부분 파일을 정리하고 대기열에 원인을 전달한다", async t => {
  const { EventEmitter } = require("node:events");
  const { promisify } = require("node:util");
  const temp = fs.realpathSync(os.tmpdir());
  const folder = fs.mkdtempSync(path.join(temp, "download-full-"));
  t.after(() => { assert.equal(path.dirname(folder), temp); fs.rmSync(folder, { recursive: true, force: true }); });
  const execFile = () => {};
  execFile[promisify.custom] = async () => ({ stdout: JSON.stringify({ id: "disk-full" }) });
  const spawn = (_exe, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    fs.writeFileSync(path.join(path.dirname(args[args.indexOf("-o") + 1]), "partial.mp4.part"), "partial");
    setImmediate(() => {
      child.stderr.emit("data", Buffer.from("ERROR: No space left"));
      child.stderr.emit("data", Buffer.from(" on device"));
      child.emit("close", 1);
    });
    return child;
  };
  const load = modules({ child_process: { execFile, spawn }, "@/lib/prisma": { prisma: {} },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: folder }, "./missav-resolver": {}, "./media-markers": {} });
  const { downloadMedia } = load("lib/downloader.ts");
  const { DownloadStorageFullError } = load("lib/media-storage.ts");
  await assert.rejects(downloadMedia("https://example.com/video", "best", { directory: folder }), DownloadStorageFullError);
  assert.deepEqual(fs.readdirSync(folder), []);
});

test("ffmpeg가 실제 트랙을 검사하고 자막 오류가 나도 영상·음성이 있으면 저장한다", async t => {
  const { EventEmitter } = require("node:events");
  const { execFile: run, execFileSync } = require("node:child_process");
  const { promisify } = require("node:util");
  const ffmpeg = require("ffmpeg-static");
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "download-verify-tracks-"));
  t.after(() => {
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const source = path.join(root, "fixture.mp4");
  const makeVideo = (hasAudio) => execFileSync(ffmpeg, [
    "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=s=32x32",
    ...(hasAudio ? ["-f", "lavfi", "-i", "anullsrc", "-c:a", "aac"] : []),
    "-t", "0.2", "-c:v", "libx264", source,
  ]);
  const execFile = () => {};
  execFile[promisify.custom] = async (bin, args, options) => args.includes("--dump-json")
    ? { stdout: JSON.stringify({ id: "demo", vcodec: "h264", acodec: "aac" }) }
    : promisify(run)(bin, args, options);
  const spawn = (_bin, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const work = path.dirname(args[args.indexOf("-o") + 1]);
    fs.copyFileSync(source, path.join(work, "downloaded.mp4"));
    setImmediate(() => child.emit("close", 1));
    return child;
  };
  const { downloadMedia } = modules({
    child_process: { execFile, spawn },
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => ({ value: root }) } } },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: root },
    "./missav-resolver": {}, "./media-markers": { parseChapters: () => [] },
  })("lib/downloader.ts");
  makeVideo(false);
  await assert.rejects(downloadMedia("https://example.com/video", "best", { subtitles: true }), /영상과 음성/);
  assert.deepEqual(fs.readdirSync(root), ["fixture.mp4"]);
  makeVideo(true);
  assert.equal((await downloadMedia("https://example.com/video", "best", { subtitles: true })).filePath, "/media/downloaded.mp4");
  assert.deepEqual(fs.readdirSync(root).sort(), ["downloaded.mp4", "fixture.mp4"]);
});

test("detectYtDlpStage는 yt-dlp 병합·후처리 로그를 merging 단계로 감지한다", () => {
  const { detectYtDlpStage } = modules({
    "@/lib/prisma": { prisma: {} },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: os.tmpdir() },
    "./missav-resolver": {}, "./media-markers": {},
  })("lib/downloader.ts");

  assert.equal(detectYtDlpStage('[Merger] Merging formats into "out.mkv"'), "merging");
  assert.equal(detectYtDlpStage("[ExtractAudio] Destination: song.mp3"), "merging");
  assert.equal(detectYtDlpStage("[FixupM3u8] Fixing MPEG-TS in MP4 container"), "merging");
  assert.equal(detectYtDlpStage("[VideoRemuxer] Remuxing video"), "merging");
  assert.equal(detectYtDlpStage("[ffmpeg] Merging formats"), "merging");
  assert.equal(detectYtDlpStage("[download]  45.2% of 4.14GiB"), null);
});

test("pickDownloadWorkRoot는 로컬 경로를 유지하고 NAS 경로는 로컬 여유 확인 후 스테이징 또는 폴백한다", async t => {
  const temp = fs.realpathSync(os.tmpdir());
  const localDir = fs.mkdtempSync(path.join(temp, "workroot-local-"));
  const stagingDir = fs.mkdtempSync(path.join(temp, "workroot-stage-"));
  t.after(() => {
    fs.rmSync(localDir, { recursive: true, force: true });
    fs.rmSync(stagingDir, { recursive: true, force: true });
  });

  const { pickDownloadWorkRoot } = modules({
    "@/lib/prisma": { prisma: {} },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: localDir },
    "./missav-resolver": {}, "./media-markers": {},
  })("lib/downloader.ts");

  const localRes = await pickDownloadWorkRoot(localDir, 1024);
  assert.deepEqual(localRes, { workRoot: localDir, stagedLocally: false });

  const uncRes = await pickDownloadWorkRoot("\\\\192.168.133.102\\mediaArchive", 1024, stagingDir);
  assert.deepEqual(uncRes, { workRoot: stagingDir, stagedLocally: true });

  const fallbackRes = await pickDownloadWorkRoot("\\\\192.168.133.102\\mediaArchive", Number.MAX_SAFE_INTEGER, stagingDir);
  assert.deepEqual(fallbackRes, { workRoot: "\\\\192.168.133.102\\mediaArchive", stagedLocally: false });
});

test("copyFileWithProgress는 진행률을 보고하고 취소 시 오류를 던진다", async t => {
  const temp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, "copy-progress-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { copyFileWithProgress, DownloadCanceledError } = modules({
    "@/lib/prisma": { prisma: {} },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: dir },
    "./missav-resolver": {}, "./media-markers": {},
  })("lib/downloader.ts");

  const src = path.join(dir, "source.bin");
  const dst = path.join(dir, "target.bin");
  const payload = Buffer.alloc(256 * 1024, 9);
  fs.writeFileSync(src, payload);

  const percents = [];
  await copyFileWithProgress(src, dst, {
    onProgress: (percent, totalBytes) => {
      assert.equal(totalBytes, payload.length);
      percents.push(percent);
    },
  });
  assert.equal(percents[0], 0);
  assert.equal(percents.at(-1), 100);
  assert.equal(Buffer.compare(fs.readFileSync(dst), payload), 0);

  const abortController = new AbortController();
  abortController.abort();
  const canceledDst = path.join(dir, "canceled.bin");
  await assert.rejects(copyFileWithProgress(src, canceledDst, { signal: abortController.signal }), DownloadCanceledError);
  assert.equal(fs.existsSync(canceledDst), false);
});

test("ytDlpJsRuntimeArgs는 Node.js 실행 경로를 포함하고 downloadMedia의 dumpJson과 spawn 인자에 전달된다", async t => {
  const { EventEmitter } = require("node:events");
  const { promisify } = require("node:util");
  const temp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, "ytdlp-runtime-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const seenExecArgs = [];
  const seenSpawnArgs = [];
  const execFile = () => {};
  execFile[promisify.custom] = async (_bin, args) => {
    seenExecArgs.push(args);
    return { stdout: JSON.stringify({ id: "RjOk03pZN2o", title: "Step", vcodec: "none", acodec: "none" }) };
  };
  const spawn = (_bin, args) => {
    seenSpawnArgs.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const work = path.dirname(args[args.indexOf("-o") + 1]);
    fs.writeFileSync(path.join(work, "step.mp4"), "video");
    setImmediate(() => child.emit("close", 0));
    return child;
  };

  const { downloadMedia, ytDlpJsRuntimeArgs } = modules({
    child_process: { execFile, spawn },
    "@/lib/prisma": { prisma: { settings: { findUnique: async () => ({ value: dir }) } } },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: dir },
    "./missav-resolver": {}, "./media-markers": { parseChapters: () => [] },
    "ffmpeg-static": null,
  })("lib/downloader.ts");

  assert.deepEqual(ytDlpJsRuntimeArgs("C:\\Program Files\\nodejs\\node.exe"), ["--js-runtimes", "node:C:\\Program Files\\nodejs\\node.exe"]);
  assert.deepEqual(ytDlpJsRuntimeArgs("/usr/bin/node"), ["--js-runtimes", "node:/usr/bin/node"]);

  await downloadMedia("https://youtu.be/RjOk03pZN2o", "best", { directory: dir });
  assert.ok(seenExecArgs.length >= 1);
  assert.equal(seenExecArgs[0][0], "--js-runtimes");
  assert.ok(seenExecArgs[0][1].startsWith("node"));
  assert.ok(seenSpawnArgs.length >= 1);
  assert.equal(seenSpawnArgs[0][0], "--js-runtimes");
  assert.ok(seenSpawnArgs[0][1].startsWith("node"));
});
