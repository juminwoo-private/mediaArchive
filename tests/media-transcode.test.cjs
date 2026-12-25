const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { modules } = require("./helpers.cjs");

const { isAlreadyLight, encodeMethods, shouldDiscardLargerCopy } = modules({
  "@/lib/downloader": { findFfmpeg: () => null },
  "@/lib/media-storage": { probeFileSystem: work => work },
  "@/lib/background-work": { scheduleWork: (_id, _label, work) => work(), observeWork: (_id, _label, work) => work() },
})("lib/media-transcode.ts");

test("저비트레이트 1080p H.264 MP4는 720p 사본을 생략하고, 비호환 코덱·고비트레이트·4K는 생성한다", () => {
  // Bilibili 1080p (55MB / 218s ≈ 2050 kbps) H.264 + AAC MP4 → 720p 생략
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 2050 }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    true,
  );
  // 480p 요청은 1080p 저비트레이트라도 여전히 생성 가능해야 한다
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 2050 }, "mov,mp4,m4a,3gp,3g2,mj2", 480, "aac"),
    false,
  );
  // 고비트레이트 1080p H.264 MP4 (8 Mbps) → 720p 생성
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 8000 }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    false,
  );
  // 4K H.264 MP4 (저비트레이트라도 4K 디코딩 부담 고려) → 720p 생성
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 3840, height: 2160, bitrateKbps: 2500 }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    false,
  );
  // AV1/HEVC 또는 mkv 컨테이너는 저비트레이트라도 모바일 호환성 때문에 720p H.264 MP4 생성
  assert.equal(
    isAlreadyLight({ codec: "av1", width: 1920, height: 1080, bitrateKbps: 1500 }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    false,
  );
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 1500 }, "matroska,webm", 720, "aac"),
    false,
  );
  // Opus 오디오가 담긴 MP4도 호환성을 위해 720p 변환 대상
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 1500, pixFmt: "yuv420p" }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "opus"),
    false,
  );
  // 10-bit(yuv420p10le) / 4:4:4(yuv444p) H.264는 구형 모바일·Safari 호환성을 위해 720p(yuv420p) 생성
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 1500, pixFmt: "yuv420p10le" }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    false,
  );
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 1500, pixFmt: "yuv444p" }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    false,
  );
  assert.equal(
    isAlreadyLight({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 1500, pixFmt: "yuvj420p" }, "mov,mp4,m4a,3gp,3g2,mj2", 720, "aac"),
    true,
  );
});

test("encodeMethods는 NVENC 가변 품질(-rc vbr -cq -b:v 0)과 H.264 원본 비트레이트 상한을 적용한다", () => {
  const methods = encodeMethods({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 3200 }, 720);
  const nvenc = methods[0].encoder;
  assert.ok(nvenc.includes("-rc") && nvenc[nvenc.indexOf("-rc") + 1] === "vbr");
  assert.ok(nvenc.includes("-cq") && nvenc[nvenc.indexOf("-cq") + 1] === "23");
  assert.ok(nvenc.includes("-b:v") && nvenc[nvenc.indexOf("-b:v") + 1] === "0");
  // 3200 * 0.85 = 2720k < 3000k
  assert.equal(nvenc[nvenc.indexOf("-maxrate") + 1], "2720k");
  assert.equal(nvenc[nvenc.indexOf("-bufsize") + 1], "5440k");

  // AV1 원본은 H.264 변환 시 효율 차이를 감안해 tier 기본 maxrate 유지
  const av1Methods = encodeMethods({ codec: "av1", width: 1920, height: 1080, bitrateKbps: 1800 }, 720);
  assert.equal(av1Methods[0].encoder[av1Methods[0].encoder.indexOf("-maxrate") + 1], "3000k");
  // 480p는 끊기는 회선용이라 움직임이 많아도 1 Mbps를 넘지 않는다
  const low = encodeMethods({ codec: "av1", width: 3840, height: 2160, bitrateKbps: 16000 }, 480)[0].encoder;
  assert.equal(low[low.indexOf("-maxrate") + 1], "1000k");

  // FFMPEG_THREADS가 설정되면 CPU(libx264) 변환의 입출력 스레드를 제한한다
  const prevThreads = process.env.FFMPEG_THREADS;
  try {
    process.env.FFMPEG_THREADS = "2";
    const cpuMethod = encodeMethods({ codec: "h264", width: 1920, height: 1080, bitrateKbps: 3200 }, 480)[2];
    assert.deepEqual(cpuMethod.input, ["-threads", "2"]);
    assert.ok(cpuMethod.encoder.includes("-threads") && cpuMethod.encoder[cpuMethod.encoder.indexOf("-threads") + 1] === "2");
  } finally {
    if (prevThreads === undefined) delete process.env.FFMPEG_THREADS;
    else process.env.FFMPEG_THREADS = prevThreads;
  }
});

test("shouldDiscardLargerCopy는 호환 H.264 MP4에서 원본보다 가볍지 않은 사본만 폐기한다", () => {
  const mb = 1024 * 1024;
  // 55MB 원본 → 82MB 720p 사본: 폐기
  assert.equal(
    shouldDiscardLargerCopy({ height: 720, universalSource: true, sourceBytes: 55 * mb, outputBytes: 82 * mb }),
    true,
  );
  // 55MB 원본 → 53MB 720p 사본(96%): 거의 안 줄어 폐기
  assert.equal(
    shouldDiscardLargerCopy({ height: 720, universalSource: true, sourceBytes: 55 * mb, outputBytes: 53 * mb }),
    true,
  );
  // 55MB 원본 → 40MB 720p 사본(73%): 유지
  assert.equal(
    shouldDiscardLargerCopy({ height: 720, universalSource: true, sourceBytes: 55 * mb, outputBytes: 40 * mb }),
    false,
  );
  // AV1/mkv 등 비호환 원본은 크기가 커져도 호환성 때문에 유지
  assert.equal(
    shouldDiscardLargerCopy({ height: 720, universalSource: false, sourceBytes: 55 * mb, outputBytes: 82 * mb }),
    false,
  );
  // 초소형 테스트 파일(<512KB)은 오탐 방지
  assert.equal(
    shouldDiscardLargerCopy({ height: 480, universalSource: true, sourceBytes: 60 * 1024, outputBytes: 70 * 1024 }),
    false,
  );
});

test("실제 ffmpeg 프로브: 저비트레이트 1080p H.264 MP4는 720p 사본을 만들지 않고 480p는 정상 생성한다", async t => {
  const ffmpegPath = require("ffmpeg-static");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transcode-light-1080-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "light-1080p.mp4");
  execFileSync(ffmpegPath, [
    "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc=duration=2:size=1920x1080:rate=24",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-pix_fmt", "yuv420p", "-c:v", "libx264", "-b:v", "1200k", "-maxrate", "1500k", "-bufsize", "3000k",
    "-c:a", "aac", "-b:a", "128k", "-y", file,
  ]);

  const transcode = modules({
    "@/lib/downloader": { findFfmpeg: () => ffmpegPath },
    "@/lib/media-storage": { probeFileSystem: work => work },
    "@/lib/background-work": { scheduleWork: (_id, _label, work) => work(), observeWork: (_id, _label, work) => work() },
  })("lib/media-transcode.ts");

  // 720p는 이미 가벼운 1080p H.264+AAC MP4라 생략(unavailable)되어야 한다
  assert.equal(await transcode.requestLowQuality({ id: "light1080", filePath: file }, false, 720), "pending");
  let status720 = "pending";
  for (let i = 0; i < 100 && status720 === "pending"; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
    status720 = await transcode.requestLowQuality({ id: "light1080", filePath: file }, false, 720);
  }
  assert.equal(status720, "unavailable");
  assert.equal(fs.existsSync(path.join(dir, "light-1080p.720p.mp4")), false);

  // 480p 요청은 정상 생성되어야 한다
  assert.equal(await transcode.requestLowQuality({ id: "light1080", filePath: file }, false, 480), "pending");
  let status480 = "pending";
  for (let i = 0; i < 200 && status480 === "pending"; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    status480 = await transcode.requestLowQuality({ id: "light1080", filePath: file }, false, 480);
  }
  assert.equal(status480, "ready");
  assert.equal(fs.existsSync(path.join(dir, "light-1080p.480p.mp4")), true);

  // 비표준 픽셀 포맷(yuv444p) 1080p H.264는 저비트레이트라도 호환 720p(yuv420p) 사본을 만들어야 한다
  const hi444 = path.join(dir, "hi444-1080p.mp4");
  execFileSync(ffmpegPath, [
    "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "testsrc=duration=2:size=1920x1080:rate=24",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-pix_fmt", "yuv444p", "-c:v", "libx264", "-b:v", "1200k",
    "-c:a", "aac", "-b:a", "128k", "-y", hi444,
  ]);
  assert.equal(await transcode.requestLowQuality({ id: "hi444", filePath: hi444 }, false, 720), "pending");
  let status444 = "pending";
  for (let i = 0; i < 200 && status444 === "pending"; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    status444 = await transcode.requestLowQuality({ id: "hi444", filePath: hi444 }, false, 720);
  }
  assert.equal(status444, "ready");
  assert.equal(fs.existsSync(path.join(dir, "hi444-1080p.720p.mp4")), true);
});
