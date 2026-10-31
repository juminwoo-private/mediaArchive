import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export class SubtitleCliQuotaError extends Error {}
export class SubtitleCliInputTooLongError extends Error {}

/** Use the installed CLI directly; no shell, copied login tokens or private APIs. */
export function subtitleCliPath(): string | null {
  const configured = process.env.ANTIGRAVITY_CLI_PATH?.trim();
  if (configured) return !/\.(cmd|bat|ps1)$/i.test(configured) && fs.existsSync(/* turbopackIgnore: true */ configured) ? configured : null;
  const name = process.platform === "win32" ? "agy.exe" : "agy";
  const candidates = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "agy", "bin", name),
    path.join(os.homedir(), ".local", "bin", name),
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean).map(dir => path.join(/* turbopackIgnore: true */ dir, name)),
  ];
  return candidates.find((file): file is string => Boolean(file && fs.existsSync(/* turbopackIgnore: true */ file))) ?? null;
}

function cliError(detail: string): Error {
  if (/429|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(detail)) return new SubtitleCliQuotaError("Antigravity 로그인 계정의 요청 한도에 도달했습니다. 한도가 풀린 뒤 이어서 번역해 주세요.");
  if (/UNSUPPORTED_CLIENT|no longer supported/i.test(detail)) return new Error("설치된 CLI가 이 계정에서 지원되지 않습니다. 현재 로그인해 사용하는 agy 실행 파일을 ANTIGRAVITY_CLI_PATH로 지정해 주세요.");
  if (/unauthenticated|authentication|login|log in|sign.in|credential|consent|401|403/i.test(detail)) return new Error("Antigravity 로그인을 확인해 주세요. 서버와 같은 Windows 계정에서 agy를 실행하고 로그인한 뒤 다시 시도하세요.");
  return new Error("Antigravity 자막 번역에 실패했습니다. agy에서 선택한 모델과 로그인 상태를 확인해 주세요.");
}

/** Stateless print-mode translation using the existing agy login and selected model. */
export async function translateWithSubtitleCli(instruction: string, input: string): Promise<string> {
  const cli = subtitleCliPath();
  if (!cli) throw new Error("Antigravity CLI를 찾을 수 없습니다. agy를 설치·로그인하거나 ANTIGRAVITY_CLI_PATH에 실행 파일을 지정하세요.");
  const prompt = `${instruction}\n\n${input}`;
  // agy text print mode takes its input as one argument, not from stdin.
  // Leave room for Windows command-line escaping; the caller splits large batches.
  if (prompt.length > 12_000) throw new SubtitleCliInputTooLongError("자막 한 줄이 너무 길어 CLI로 번역하지 못했습니다.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "media-agy-"));
  try {
    const settings = path.join(tmp, "settings.json");
    fs.writeFileSync(settings, JSON.stringify({
      toolPermission: "strict", allowNonWorkspaceAccess: false,
      permissions: { allow: [], deny: ["*", "read(*)", "write(*)", "read_file(*)", "write_file(*)", "command(*)", "url(*)", "mcp(*)"], ask: [] },
    }));
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_GENAI_USE_GCA", "GOOGLE_GEMINI_BASE_URL"]) delete env[key];
    const args = ["--print=" + prompt, "--output-format", "json", "--mode", "plan", "--settings", settings, "--disable-slash-commands", "--print-timeout", "150s"];
    const model = process.env.ANTIGRAVITY_CLI_MODEL?.trim();
    if (model) args.push("--model", model);
    return await new Promise<string>((resolve, reject) => {
      const proc = spawn(cli, args, { cwd: tmp, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", settled = false;
      const finish = (error?: Error, text = "") => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve(text);
      };
      const timer = setTimeout(() => { proc.kill(); finish(new Error("Antigravity 번역 응답이 지연되어 멈췄습니다. 다시 누르면 이어서 번역합니다.")); }, 180_000);
      proc.stdout.setEncoding("utf8"); proc.stderr.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (Buffer.byteLength(stdout) > 2 * 1024 * 1024) { proc.kill(); finish(new Error("Antigravity 번역 응답이 너무 큽니다.")); }
      });
      proc.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-16_000); });
      proc.on("error", () => finish(new Error("agy를 실행하지 못했습니다. ANTIGRAVITY_CLI_PATH를 확인해 주세요.")));
      proc.on("close", code => {
        if (settled) return;
        let result;
        try { result = JSON.parse(stdout); } catch { finish(cliError(stderr)); return; }
        if (code !== 0 || result.error || result.status !== "SUCCESS") { finish(cliError(JSON.stringify(result.error ?? {}) + stderr)); return; }
        if (typeof result.response !== "string") { finish(new Error("Antigravity가 올바른 번역 응답을 반환하지 않았습니다.")); return; }
        finish(undefined, result.response);
      });
    });
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    catch { console.warn("[subtitle-cli] 임시 설정 폴더 정리를 완료하지 못했습니다."); }
  }
}
