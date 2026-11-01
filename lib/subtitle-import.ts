const MAX_SECONDS = 7 * 24 * 60 * 60;
export const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

function timestamp(value: string): number {
  const match = value.match(/^(?:(\d{1,3}):)?([0-5]\d):([0-5]\d)[.,](\d{1,3})$/);
  if (!match) throw new Error("자막의 시간 형식을 확인해 주세요.");
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, "0")) / 1000;
  if (seconds > MAX_SECONDS) throw new Error("자막 시간이 너무 깁니다.");
  return seconds;
}

function vttTime(value: number): string {
  const ms = Math.round(value * 1000);
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}

/** Validate and convert SRT to WebVTT; leave valid WebVTT formatting intact. */
export function parseSubtitleFile(filename: string, bytes: Uint8Array): { vtt: string; count: number } {
  if (bytes.length === 0 || bytes.length > MAX_SUBTITLE_BYTES) throw new Error("자막 파일은 2MB 이하의 텍스트 파일이어야 합니다.");
  const extension = filename.toLowerCase().match(/\.(srt|vtt)$/)?.[1];
  if (!extension) throw new Error("SRT 또는 VTT 자막 파일을 선택해 주세요.");
  let text: string;
  try {
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { text = new TextDecoder("euc-kr", { fatal: true }).decode(bytes); }
  } catch { throw new Error("자막 파일의 문자 인코딩을 읽을 수 없습니다."); }
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (text.includes("\0")) throw new Error("자막 파일에 올바르지 않은 문자가 있습니다.");
  if (extension === "vtt" && !/^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(text)) throw new Error("VTT 파일에 WEBVTT 헤더가 없습니다.");
  const blocks = text.split(/\n[ \t]*\n/);
  if (extension === "vtt") blocks.shift();
  let count = 0;
  const converted: string[] = [];
  for (const block of blocks) {
    if (extension === "vtt" && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue;
    const lines = block.split("\n");
    const index = lines.findIndex(line => line.includes("-->"));
    if (index < 0 || index > 1 || index === lines.length - 1) throw new Error("자막의 시간과 내용을 확인해 주세요.");
    const timing = lines[index].match(/^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/);
    if (!timing) throw new Error("자막의 시간 형식을 확인해 주세요.");
    const start = timestamp(timing[1]), end = timestamp(timing[2]);
    if (end <= start || !lines.slice(index + 1).join("\n").trim()) throw new Error("자막의 시작·종료 시간과 내용을 확인해 주세요.");
    if (++count > 20000) throw new Error("자막 줄이 너무 많습니다.");
    if (extension === "srt") converted.push(`${vttTime(start)} --> ${vttTime(end)}\n${lines.slice(index + 1).join("\n")}`);
  }
  if (!count) throw new Error("시간 정보가 있는 자막을 찾지 못했습니다.");
  return { vtt: extension === "srt" ? `WEBVTT\n\n${converted.join("\n\n")}\n` : `${text}\n`, count };
}
