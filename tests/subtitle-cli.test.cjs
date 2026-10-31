const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { modules } = require("./helpers.cjs");

let folder;
const keys = ["ANTIGRAVITY_CLI_PATH", "ANTIGRAVITY_CLI_MODEL", "GEMINI_API_KEY", "AUTO_SUBTITLE_TRANSLATOR"];
const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
test.before(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-cli-test-"));
  const cli = path.join(folder, "agy.exe"); fs.writeFileSync(cli, "");
  process.env.ANTIGRAVITY_CLI_PATH = cli;
  process.env.GEMINI_API_KEY = "must-not-be-used";
  delete process.env.ANTIGRAVITY_CLI_MODEL;
});
test.after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  fs.rmSync(folder, { recursive: true, force: true });
});

function runner(reply) {
  let invocation;
  const api = modules({ "node:child_process": { spawn(command, args, options) {
    const proc = new EventEmitter();
    Object.assign(proc, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() { proc.emit("close", null); } });
    invocation = { command, args, options };
    setImmediate(() => reply(proc, invocation));
    return proc;
  } } })("lib/subtitle-cli.ts");
  return { ...api, invocation: () => invocation };
}

test("agy uses its existing login in a separate workspace, without a shell or inherited API key", async () => {
  const api = runner((proc, invocation) => {
    const { command, args, options } = invocation;
    assert.equal(command, process.env.ANTIGRAVITY_CLI_PATH);
    assert.equal(options.shell, undefined);
    assert.equal(options.windowsHide, true);
    assert.notEqual(options.cwd, process.cwd());
    assert.equal(options.env.GEMINI_API_KEY, undefined);
    const settings = JSON.parse(fs.readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
    assert.equal(settings.toolPermission, "strict");
    assert.equal(settings.allowNonWorkspaceAccess, false);
    assert.ok(settings.permissions.deny.includes("read(*)"));
    assert.ok(settings.permissions.deny.includes("command(*)"));
    assert.equal(args[args.indexOf("--mode") + 1], "plan");
    assert.equal(args.includes("--model"), false);
    assert.ok(args.includes("--disable-slash-commands"));
    assert.match(args[0], /^--print=Translate only\n\n\["Hello","\$\(ignore\)"\]$/);
    const bytes = Buffer.from(JSON.stringify({ status: "SUCCESS", response: '["안녕하세요","감사합니다"]' }));
    for (const byte of bytes) proc.stdout.write(Buffer.from([byte]));
    proc.emit("close", 0);
  });
  assert.equal(await api.translateWithSubtitleCli("Translate only", '["Hello","$(ignore)"]'), '["안녕하세요","감사합니다"]');
  assert.equal(fs.existsSync(api.invocation().options.cwd), false);
});

test("CLI failures never expose credentials or input and have a separate quota error", async () => {
  for (const [detail, pattern, quota] of [["quota RESOURCE_EXHAUSTED", /로그인 계정.*한도/, true], ["authentication failed", /로그인/, false], ["internal failure", /번역에 실패/, false], ["UNSUPPORTED_CLIENT", /지원되지/, false]]) {
    const api = runner(proc => { proc.stderr.write(detail + " secret-token private-subtitles"); proc.stdout.write(JSON.stringify({ error: { message: detail } })); proc.emit("close", 1); });
    await assert.rejects(api.translateWithSubtitleCli("Translate", "private-subtitles"), error => {
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /secret-token|private-subtitles/);
      assert.equal(error instanceof api.SubtitleCliQuotaError, quota);
      return true;
    });
  }
});

test("CLI rejects invalid or failed output and supports a separate model setting", async () => {
  process.env.ANTIGRAVITY_CLI_MODEL = "gemini-3.8-flash-medium";
  try {
    for (const result of ["not-json", JSON.stringify({ status: "ERROR", response: "[]" }), JSON.stringify({ status: "SUCCESS", response: null })]) {
      const api = runner((proc, invocation) => {
        assert.equal(invocation.args[invocation.args.indexOf("--model") + 1], "gemini-3.8-flash-medium");
        proc.stdout.write(result); proc.emit("close", 0);
      });
      await assert.rejects(api.translateWithSubtitleCli("Translate", "[]"));
    }
  } finally { delete process.env.ANTIGRAVITY_CLI_MODEL; }
});

test("missing executables and oversized prompts fail before starting a process", async () => {
  const api = runner(() => { throw new Error("Must not start"); });
  await assert.rejects(api.translateWithSubtitleCli("Translate", "x".repeat(13000)), api.SubtitleCliInputTooLongError);
  assert.equal(api.invocation(), undefined);
  const original = process.env.ANTIGRAVITY_CLI_PATH;
  try {
    process.env.ANTIGRAVITY_CLI_PATH = path.join(folder, "missing.exe");
    assert.equal(api.subtitleCliPath(), null);
    await assert.rejects(api.translateWithSubtitleCli("Translate", "[]"), /찾을 수 없습니다/);
    assert.equal(api.invocation(), undefined);
  } finally { process.env.ANTIGRAVITY_CLI_PATH = original; }
});

test("subtitle CLI translation bypasses API keys and API quotas while preserving line order and times", async () => {
  process.env.AUTO_SUBTITLE_TRANSLATOR = "antigravity-cli";
  const apiKey = process.env.GEMINI_API_KEY, whisperBefore = process.env.WHISPER_DIR;
  delete process.env.GEMINI_API_KEY;
  const whisper = path.join(folder, "whisper");
  fs.mkdirSync(path.join(whisper, "bin", "Release"), { recursive: true });
  fs.mkdirSync(path.join(whisper, "models"), { recursive: true });
  fs.writeFileSync(path.join(whisper, "bin", "Release", "whisper-cli.exe"), "");
  fs.writeFileSync(path.join(whisper, "models", "ggml-large-v3-turbo-q8_0.bin"), "");
  process.env.WHISPER_DIR = whisper;
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = () => { throw new Error("API must not be called"); };
  try {
    const auto = modules({
      "@/lib/downloader": { findFfmpeg: () => "installed" },
      "@/lib/subtitle-cli": { subtitleCliPath: () => "installed", SubtitleCliQuotaError: class extends Error {}, SubtitleCliInputTooLongError: class extends Error {}, translateWithSubtitleCli: async (_instruction, input) => {
        requests.push(JSON.parse(input)); return '```json\n["첫 줄","둘째 줄"]\n```';
      } },
      "@/lib/discovery-quota": { DiscoveryQuotaError: class extends Error {}, reserveDiscoveryQuota: () => { throw new Error("API quota must not be consumed"); } },
    })("lib/auto-subtitles.ts");
    const state = { version: 1, lang: "en", cues: [{ id: 0, start: 3, end: 5, text: "First" }, { id: 1, start: 8, end: 10, text: "Second" }], seq: 0, complete: false, notice: "", windows: 1, windowsDone: [], glossary: [{ source: "Name", target: "이름" }] };
    assert.equal(auto.autoSubtitlesAvailable(), true, "CLI translation must work without an API key");
    await auto.translatePending(state, "Title", true);
    assert.deepEqual(state.cues.map(c => [c.start, c.end, c.ko]), [[3, 5, "첫 줄"], [8, 10, "둘째 줄"]]);
    assert.deepEqual(requests[0].lines, ["First", "Second"]);
    assert.equal(requests[0].glossary[0].target, "이름");
    assert.equal(auto.autoSubtitleInfo({ id: "unused", filePath: "unused" }).translator, "antigravity-cli");
  } finally {
    global.fetch = originalFetch; delete process.env.AUTO_SUBTITLE_TRANSLATOR;
    if (apiKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = apiKey;
    if (whisperBefore === undefined) delete process.env.WHISPER_DIR; else process.env.WHISPER_DIR = whisperBefore;
  }
});

test("long subtitle batches split below the normal retry minimum without losing or reordering lines", async () => {
  process.env.AUTO_SUBTITLE_TRANSLATOR = "antigravity-cli";
  class InputTooLong extends Error {}
  const batches = [];
  try {
    const auto = modules({ "@/lib/subtitle-cli": {
      subtitleCliPath: () => "installed", SubtitleCliQuotaError: class extends Error {}, SubtitleCliInputTooLongError: InputTooLong,
      translateWithSubtitleCli: async (_instruction, input) => {
        const { lines } = JSON.parse(input);
        if (input.length > 4000) throw new InputTooLong();
        batches.push(lines.length);
        return JSON.stringify(lines.map(line => `KO:${line}`));
      },
    } })("lib/auto-subtitles.ts");
    const cues = Array.from({ length: 10 }, (_, id) => ({ id, start: id * 5, end: id * 5 + 3, text: `${id}:` + "x".repeat(1000) }));
    const state = { version: 1, lang: "en", cues, seq: 0, complete: false, notice: "", windows: 1, windowsDone: [] };
    await auto.translatePending(state, "Title", true);
    assert.equal(batches.reduce((sum, count) => sum + count, 0), 10);
    assert.ok(batches.every(count => count < 10));
    assert.ok(cues.every((cue, id) => cue.ko === `KO:${cue.text}` && cue.start === id * 5));
  } finally { delete process.env.AUTO_SUBTITLE_TRANSLATOR; }
});
