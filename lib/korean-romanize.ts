const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;

const INITIALS = [
  "g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s",
  "ss", "", "j", "jj", "ch", "k", "t", "p", "h",
] as const;

const MEDIALS = [
  "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae",
  "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i",
] as const;

// 종성(어말·자음 앞 기본값)
const FINALS_CODA = [
  "", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "p", "l", "l", "p", "l",
  "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "",
] as const;

// 다음 글자가 'ㅇ'(모음)으로 시작할 때의 연음 분해 [남는 종성, 다음 초성]
const LIAISON_MAP: Record<number, readonly [string, string]> = {
  1: ["", "g"],    // ㄱ
  2: ["", "kk"],   // ㄲ
  3: ["g", "s"],   // ㄳ
  4: ["", "n"],    // ㄴ
  5: ["n", "j"],   // ㄵ
  6: ["n", ""],    // ㄶ
  7: ["", "d"],    // ㄷ
  8: ["", "r"],    // ㄹ
  9: ["l", "g"],   // ㄺ
  10: ["l", "m"],  // ㄻ
  11: ["l", "b"],  // ㄼ
  12: ["l", "s"],  // ㄽ
  13: ["l", "t"],  // ㄾ
  14: ["l", "p"],  // ㄿ
  15: ["l", ""],   // ㅀ
  16: ["", "m"],   // ㅁ
  17: ["", "b"],   // ㅂ
  18: ["b", "s"],  // ㅄ
  19: ["", "s"],   // ㅅ
  20: ["", "ss"],  // ㅆ
  21: ["ng", ""],  // ㅇ
  22: ["", "j"],   // ㅈ
  23: ["", "ch"],  // ㅊ
  24: ["", "k"],   // ㅋ
  25: ["", "t"],   // ㅌ
  26: ["", "p"],   // ㅍ
  27: ["", ""],    // ㅎ
};

const NASAL_INDICES = new Set([2, 6]); // ㄴ, ㅁ
const G_FINALS = new Set([1, 2, 3, 9, 24]); // ㄱ 계열
const D_FINALS = new Set([7, 19, 20, 22, 23, 25]); // ㄷ·ㅅ·ㅈ·ㅌ 계열
const B_FINALS = new Set([11, 14, 17, 18, 26]); // ㅂ·ㅍ 계열

interface Syllable {
  init: number;
  med: number;
  fin: number;
}

function parseHangul(ch: string): Syllable | null {
  const code = ch.charCodeAt(0);
  if (code < HANGUL_BASE || code > HANGUL_END) return null;
  const offset = code - HANGUL_BASE;
  const fin = offset % 28;
  const med = ((offset - fin) / 28) % 21;
  const init = Math.floor(offset / 588);
  return { init, med, fin };
}

/** 문자열에 한글 완성형 음절이 포함되어 있는지 확인한다. */
export function hasHangul(text: string): boolean {
  return /[가-힣]/u.test(text);
}

/**
 * 한글을 국립국어원 로마자 표기법 기반으로 음차한다.
 * 연음·유음화(ㄹ+ㄹ -> ll, 빌려온 -> billyeoon)·비음화 등 주요 음운 변화를 반영한다.
 */
export function romanizeKorean(text: string): string {
  const chars = Array.from(text);
  const parsed = chars.map(parseHangul);
  const out: string[] = [];

  // 다음 음절에 넘어갈 초성 오버라이드
  let nextInitOverride: string | null = null;

  for (let i = 0; i < chars.length; i++) {
    const cur = parsed[i];
    if (!cur) {
      nextInitOverride = null;
      out.push(chars[i].toLowerCase());
      continue;
    }

    const initStr = nextInitOverride ?? INITIALS[cur.init];
    nextInitOverride = null;
    const medStr = MEDIALS[cur.med];
    const next = i + 1 < parsed.length ? parsed[i + 1] : null;

    let codaStr: string = FINALS_CODA[cur.fin];

    if (cur.fin !== 0 && next) {
      if (next.init === 11) {
        // 뒤 음절이 'ㅇ'으로 시작하는 경우 연음·구개음화 처리
        if ((cur.fin === 7 || cur.fin === 25) && next.med === 20) {
          // 구개음화: ㄷ/ㅌ + 이 -> 지/치
          codaStr = "";
          nextInitOverride = cur.fin === 7 ? "j" : "ch";
        } else {
          const mapped = LIAISON_MAP[cur.fin];
          if (mapped) {
            codaStr = mapped[0];
            nextInitOverride = mapped[1];
          }
        }
      } else if (cur.fin === 8 && next.init === 5) {
        // ㄹ + ㄹ -> l + l (예: 빌려온 -> billyeoon)
        codaStr = "l";
        nextInitOverride = "l";
      } else if ((cur.fin === 4 && next.init === 5) || (cur.fin === 8 && next.init === 2)) {
        // ㄴ + ㄹ, ㄹ + ㄴ -> l + l
        codaStr = "l";
        nextInitOverride = "l";
      } else if (NASAL_INDICES.has(next.init)) {
        // 비음화 (ㄱ/ㄷ/ㅂ 계열 + ㄴ/ㅁ)
        if (G_FINALS.has(cur.fin)) codaStr = "ng";
        else if (D_FINALS.has(cur.fin)) codaStr = "n";
        else if (B_FINALS.has(cur.fin)) codaStr = "m";
      } else if (cur.fin === 27 && (next.init === 0 || next.init === 3 || next.init === 12)) {
        // ㅎ + ㄱ/ㄷ/ㅈ -> 격음화 k/t/ch
        codaStr = "";
        nextInitOverride = next.init === 0 ? "k" : next.init === 3 ? "t" : "ch";
      } else if ((cur.fin === 1 || cur.fin === 7 || cur.fin === 17 || cur.fin === 22) && next.init === 18) {
        // ㄱ/ㄷ/ㅂ/ㅈ + ㅎ -> k/t/p/ch
        codaStr = "";
        nextInitOverride = cur.fin === 1 ? "k" : cur.fin === 7 ? "t" : cur.fin === 17 ? "p" : "ch";
      }
    }

    out.push(initStr, medStr, codaStr);
  }

  return out.join("");
}

/**
 * 한글 ↔ 로마자 간 표기 차이를 흡수한 비교용 키를 만든다.
 * - oo ↔ u, ee ↔ i, oe ↔ we, ae ↔ e, r ↔ l, 중복 자음 축약 등을 정규화
 */
export function romanMatchKey(text: string): string {
  const normalized = text.normalize("NFKC").toLowerCase();
  const raw = hasHangul(normalized) ? romanizeKorean(normalized) : normalized;
  return raw
    .replace(/[^a-z0-9]/g, "")
    .replace(/oo/g, "u")
    .replace(/ee/g, "i")
    .replace(/oe/g, "we")
    .replace(/ae/g, "e")
    .replace(/r/g, "l")
    .replace(/(.)\1+/g, "$1");
}
