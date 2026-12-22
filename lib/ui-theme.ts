export const THEME_STORAGE_KEY = "media-archive-ui-theme";
export const THEMES = [
  { value: "cream", label: "크림", short: "크림", description: "따뜻한 도트 종이와 포토카드", preview: "url(/themes/cream-mark.svg) center / 86% no-repeat, radial-gradient(circle at 70% 35%, #dba29b 16%, transparent 17%), #f7f3ec" },
  { value: "cinema", label: "시네마", short: "시네마", description: "어두운 상영관과 은은한 조명", preview: "url(/themes/cinema-mark.svg) center / 86% no-repeat, radial-gradient(ellipse at top, #8065bf, #161820 75%)" },
  { value: "y2k", label: "Y2K 실버", short: "Y2K", description: "디지털 카메라와 실버 크롬", preview: "url(/themes/y2k-mark.svg) center / 86% no-repeat, linear-gradient(145deg, #9daac2, white 42%, #b1bed6 55%, #edf4ff)" },
  { value: "press", label: "팝 프레스", short: "팝 프레스", description: "옐로 포스터와 굵은 잉크 테두리", preview: "url(/themes/press-mark.svg) center / 86% no-repeat, linear-gradient(130deg, #ffda45 50%, #1d1c26 50% 65%, #ff785f 65%)" },
  { value: "blueprint", label: "블루프린트", short: "블루프린트", description: "청록색 눈금과 정밀한 설계 도면", preview: "url(/themes/blueprint-mark.svg) center / 86% no-repeat, repeating-linear-gradient(90deg, #74d9fa77 0 1px, transparent 1px 8px), repeating-linear-gradient(#74d9fa77 0 1px, #102e56 1px 8px)" },
  { value: "jazz", label: "재즈 라운지", short: "재즈 라운지", description: "녹색 벨벳과 금빛 레코드 홈", preview: "url(/themes/jazz-mark.svg) center / 86% no-repeat, repeating-radial-gradient(circle at 35% 95%, #e5c183 0 1px, #10352f 2px 6px)" },
  { value: "pixel", label: "픽셀 팝", short: "픽셀 팝", description: "분홍 구름과 라임색 8비트 아케이드", preview: "url(/themes/pixel-bunny.svg) center / contain no-repeat, linear-gradient(#ef8bc9 44%, #ffafbf 44% 76%, #fff9ec 76%)" },
  { value: "arcade", label: "레트로 오락실", short: "오락실", description: "금빛 타이틀과 조이스틱이 있는 밤의 오락실", preview: "url(/themes/arcade-stick.svg) center / contain no-repeat, linear-gradient(#10152c 65%, #efad49 65% 82%, #90522a 82%)" },
  { value: "inlay", label: "자개함", short: "자개함", description: "검은 옻칠 위에 피어난 자개 꽃과 비취빛 테두리", preview: "url(/themes/inlay-floral.svg) center / contain no-repeat, #0b111b" },
  { value: "sea", label: "여름엽서", short: "여름엽서", description: "푸른 파도와 항공우편 무늬를 담은 여름 엽서", preview: "url(/themes/sea-waves.svg) center bottom / 100% 80% no-repeat, #9cdfff" },
  { value: "christmas", label: "크리스마스", short: "성탄절", description: "눈 덮인 전나무 숲과 금빛 오너먼트를 담은 크리스마스 카드", preview: "url(/themes/christmas.svg) center top / contain no-repeat, #144738" },
  { value: "seollal", label: "설날", short: "설날", description: "한지 위에 떠오른 새해의 해와 색동 복주머니", preview: "url(/themes/seollal-pouch.svg) center / contain no-repeat, #20375a" },
  { value: "pokemon", label: "포켓몬", short: "포켓몬", description: "피카츄와 몬스터볼을 담은 노란색 포켓몬 도감", preview: "url(/themes/pokemon-pikachu.svg) center / contain no-repeat, #ffda45" },
  { value: "dragonball", label: "드래곤볼", short: "드래곤볼", description: "카메하우스와 근두운 · 드래곤 레이더로 일곱 구슬 모으기", preview: "url(/themes/dragonball-mark.svg) center / contain no-repeat, #85d9ff" },
  { value: "chiikawa", label: "치이카와", short: "치이카와", description: "치이카와와 친구들의 봄 소풍 · 간식 도장 모으기", preview: "url(/themes/chiikawa-mark.svg) center / contain no-repeat, #ffdce7" },
  { value: "quest", label: "용사의 모험", short: "용사", description: "달빛 성채와 용사의 모험 수첩 · 시청 기록으로 레벨 올리기", preview: "url(/themes/quest-mark.svg) center / contain no-repeat, #242040" },
] as const;
export const ACCENTS = [
  ["체리", "#e03a62"], ["라벤더", "#7c5cff"], ["일렉트릭 블루", "#2563eb"],
  ["민트", "#10b981"], ["피치", "#f97316"], ["실버 로즈", "#ec4899"],
] as const;

export interface ThemePreferences {
  themeMode: (typeof THEMES)[number]["value"];
  accentHex: string;
  autoAccent?: boolean;
  customBrandTitle: string;
}
export const DEFAULT_THEME: ThemePreferences = { themeMode: "cream", accentHex: "#e03a62", autoAccent: true, customBrandTitle: "" };

export function sanitize(value: Partial<ThemePreferences> | null, modes: readonly string[] = THEMES.map(theme => theme.value)): ThemePreferences {
  const mode = value?.themeMode && modes.includes(value.themeMode) ? value.themeMode : "cream";
  const saved = typeof value?.accentHex === "string" && /^#[0-9a-f]{6}$/i.test(value.accentHex) ? value.accentHex.toLowerCase() : "";
  // Older settings stored the default cherry color even when only the theme changed.
  const autoAccent = !saved || value?.autoAccent === true || (value?.autoAccent === undefined && saved === "#e03a62");
  const presets: Partial<Record<ThemePreferences["themeMode"], string>> = {
    cinema: "#ffb84d", y2k: "#5b62d6", press: "#d8401f", blueprint: "#6fd8ff", jazz: "#e6bb66", pixel: "#c9347f", arcade: "#ffce64",
    dragonball: "#ed570d", chiikawa: "#d7537a", quest: "#ffd277", pokemon: "#2453b7", seollal: "#ae382c", christmas: "#b32640", sea: "#0064bc", inlay: "#8bedd8",
  };
  const preset = presets[mode] ?? "#e03a62";
  return {
    themeMode: mode,
    accentHex: autoAccent ? preset : saved,
    autoAccent,
    customBrandTitle: typeof value?.customBrandTitle === "string" ? value.customBrandTitle.slice(0, 28) : "",
  };
}

// Keep browser initialization and live updates on the same color calculation.
export function applyTheme(value: ThemePreferences) {
  const root = document.documentElement;
  root.dataset.theme = value.themeMode;
  const rgb = [1, 3, 5].map(index => parseInt(value.accentHex.slice(index, index + 2), 16));
  const css = (color: number[]) => color.join(", ");
  const luminance = (color: number[]) => color.map(channel => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  }).reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const contrast = (a: number[], b: number[]) => {
    const first = luminance(a);
    const second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };
  const accessible = (background: number[], toward: number, minimum: number) => {
    let result = rgb;
    for (let step = 1; contrast(result, background) < minimum && step <= 32; step++) {
      result = rgb.map(channel => Math.round(channel + (toward - channel) * step / 32));
    }
    return `rgb(${css(result)})`;
  };
  const darkSurfaces: Partial<Record<ThemePreferences["themeMode"], number[]>> = {
    cinema: [40, 44, 58], blueprint: [30, 60, 91], jazz: [38, 66, 59], arcade: [46, 48, 88],
    inlay: [36, 50, 68], quest: [59, 52, 89],
  };
  const dark = darkSurfaces[value.themeMode];
  const lightSurfaces: Partial<Record<ThemePreferences["themeMode"], number[]>> = {
    dragonball: [186, 225, 249], chiikawa: [255, 219, 231],
    press: [255, 218, 69], pixel: [255, 171, 191],
    sea: [203, 240, 255], christmas: [218, 230, 218], seollal: [230, 222, 203], pokemon: [255, 218, 69],
  };
  const surface = dark ?? lightSurfaces[value.themeMode] ?? [230, 226, 223];
  const primaryText = accessible(surface, dark ? 255 : 0, 4.7);
  const themeColors: Record<ThemePreferences["themeMode"], string> = {
    cream: "#f7f3ec",
    cinema: "#0d0e12",
    y2k: "#eceff4",
    press: "#fff4d6",
    blueprint: "#081a34",
    jazz: "#0b201c",
    pixel: "#ffabbf",
    arcade: "#0f1326",
    inlay: "#0b111b",
    sea: "#cbf0ff",
    christmas: "#f9f5e9",
    seollal: "#faf4e6",
    pokemon: "#ffda45",
    quest: "#15152e",
    dragonball: "#beebff",
    chiikawa: "#fff3ed",
  };
  // 크림과 공통 규칙은 기본 번들에 있다. 첫 표시와 테마 전환에서 같은 링크를 관리한다.
  if (document.head) {
    const previous = document.head.querySelector<HTMLLinkElement>("link[data-archive-theme]");
    const mode = value.themeMode;
    if (mode !== previous?.dataset.archiveTheme) {
      previous?.remove();
      if (mode !== "cream" && Object.hasOwn(themeColors, mode)) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.dataset.archiveTheme = mode;
        link.href = `/themes/${mode}.css`;
        link.setAttribute("blocking", "render");
        link.onerror = () => link.remove();
        document.head.append(link);
      }
    }
  }
  // 어두운 테마의 밝은 강조색은 탁하게 낮추지 않고 그대로 쓰면서 글자를 어둡게 한다.
  const darkInk = [23, 22, 31];
  const brightAccent = Boolean(dark) && contrast(rgb, darkInk) >= 6;
  root.style.setProperty("--primary-rgb", css(rgb));
  root.style.setProperty("--primary-ink", `rgb(${css(brightAccent ? darkInk : [255, 255, 255])})`);
  root.style.setProperty("--primary", brightAccent ? `rgb(${css(rgb)})` : accessible([255, 255, 255], 0, 4.6));
  root.style.setProperty("--primary-strong", brightAccent ? `rgb(${css(rgb)})` : accessible([255, 255, 255], 0, 5.2));
  root.style.setProperty("--primary-hover", brightAccent ? `rgb(${css(rgb.map(channel => Math.round(channel + (255 - channel) * .25)))})` : accessible([255, 255, 255], 0, 5));
  root.style.setProperty("--primary-text", primaryText);
  root.style.setProperty("--accent", primaryText);
  document.querySelector?.('meta[name="theme-color"]')?.setAttribute("content", themeColors[value.themeMode] ?? "#f7f3ec");
}

export function themeBootScript() {
  const modes = JSON.stringify(THEMES.map(theme => theme.value));
  return `try{(${applyTheme.toString()})( (${sanitize.toString()})(JSON.parse(localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})||"null"), ${modes}) );}catch{}`;
}
