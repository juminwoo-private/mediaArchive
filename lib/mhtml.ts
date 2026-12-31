/**
 * MHT(MHTML) 파일에서 HTML 본문 꺼내기. 휴대폰 브라우저의 "페이지 다운로드"는 문서를 .mht/.mhtml로 저장하는데,
 * 이것은 메일 형식(MIME)으로 HTML·그림을 묶은 파일이라 HTML 글자가 quoted-printable(=3D, 76자 줄 끊기)이나
 * base64로 바뀌어 있다. 그대로는 나무위키 해석기가 읽지 못하므로 HTML 부분만 원래 글자로 되돌린다.
 * 브라우저와 서버 양쪽에서 쓰도록 Buffer 대신 TextEncoder/TextDecoder만 쓴다
 */

type Part = { headers: Map<string, string>; body: string };

const HEADER_END = /\r?\n\r?\n/;

function parseHeaders(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  // 다음 줄이 공백으로 시작하면 앞 줄에 이어지는 값이다
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return headers;
}

function splitPart(text: string): Part {
  const match = HEADER_END.exec(text);
  if (!match) return { headers: parseHeaders(text), body: "" };
  return { headers: parseHeaders(text.slice(0, match.index)), body: text.slice(match.index + match[0].length) };
}

function param(value: string | undefined, name: string): string | null {
  const match = value?.match(new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i"));
  return match ? (match[1] ?? match[2] ?? null) : null;
}

/** 파일 앞부분이 MIME 머리글(MIME-Version과 multipart 또는 html 본문)이면 MHT로 본다 */
export function isMhtml(text: string): boolean {
  const head = text.slice(0, 4096);
  const match = HEADER_END.exec(head);
  if (!match || /^\s*</.test(head)) return false;
  const headers = parseHeaders(head.slice(0, match.index));
  return headers.has("mime-version") && /^(multipart\/|text\/html)/i.test(headers.get("content-type") ?? "");
}

function latin1Bytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function quotedPrintableBytes(text: string): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: number[] = [];
  const source = text.replace(/=\r?\n/g, ""); // 76자에서 끊은 줄(끝이 =)은 이어 붙인다
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(source.slice(i + 1, i + 3))) {
      chunks.push(parseInt(source.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (char.charCodeAt(0) < 0x80) {
      chunks.push(char.charCodeAt(0));
    } else {
      chunks.push(...encoder.encode(char)); // 규칙과 달리 인코딩되지 않은 한글이 섞여 있어도 살린다
    }
  }
  return Uint8Array.from(chunks);
}

function decodeBytes(bytes: Uint8Array, charset: string | null): string {
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes); // 모르는 문자 집합 이름
  }
}

function decodePart(part: Part): string {
  const encoding = (part.headers.get("content-transfer-encoding") ?? "").toLowerCase();
  const charset = param(part.headers.get("content-type"), "charset");
  const body = part.body.replace(/(\r?\n)+$/, ""); // 다음 경계 앞의 빈 줄은 본문이 아니다
  if (encoding === "quoted-printable") return decodeBytes(quotedPrintableBytes(body), charset);
  if (encoding === "base64") {
    try {
      return decodeBytes(latin1Bytes(atob(body.replace(/\s+/g, ""))), charset);
    } catch {
      return "";
    }
  }
  return body; // 7bit·8bit·binary: 파일을 읽을 때 이미 글자로 바뀌어 있다
}

/** MHT 안의 첫 HTML 부분을 원래 글자로 되돌려 돌려준다. HTML 부분이 없으면 null */
export function extractHtmlFromMhtml(text: string): string | null {
  const top = splitPart(text);
  const contentType = top.headers.get("content-type") ?? "";
  if (/^text\/html/i.test(contentType)) return decodePart(top) || null;

  const boundary = param(contentType, "boundary");
  if (!boundary) return null;
  for (const chunk of top.body.split(`--${boundary}`)) {
    if (chunk.startsWith("--")) break; // 마지막 경계(--경계--)
    const part = splitPart(chunk.replace(/^\r?\n/, ""));
    if (/^text\/html/i.test(part.headers.get("content-type") ?? "")) return decodePart(part) || null;
  }
  return null;
}
