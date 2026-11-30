export const THEME_STORAGE_KEY = "media-archive-ui-theme";
export const THEMES = [
  { value: "cream", label: "크림", preview: "#f7f3ec" },
  { value: "cinema", label: "시네마", preview: "#161820" },
  { value: "y2k", label: "Y2K 실버", preview: "#eceff4" },
] as const;
export const ACCENTS = [
  ["체리", "#e03a62"], ["라벤더", "#7c5cff"], ["일렉트릭 블루", "#2563eb"],
  ["민트", "#10b981"], ["피치", "#f97316"], ["실버 로즈", "#ec4899"],
] as const;

export interface ThemePreferences {
  themeMode: (typeof THEMES)[number]["value"];
  accentHex: string;
  customBrandTitle: string;
}
export const DEFAULT_THEME: ThemePreferences = { themeMode: "cream", accentHex: "#e03a62", customBrandTitle: "" };

export function sanitize(value: Partial<ThemePreferences> | null): ThemePreferences {
  const mode = value?.themeMode;
  return {
    themeMode: mode === "cinema" || mode === "y2k" ? mode : "cream",
    accentHex: typeof value?.accentHex === "string" && /^#[0-9a-f]{6}$/i.test(value.accentHex) ? value.accentHex.toLowerCase() : "#e03a62",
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
  const dark = value.themeMode === "cinema";
  const surface = dark ? [40, 44, 58] : [230, 226, 223];
  root.style.setProperty("--primary-rgb", css(rgb));
  root.style.setProperty("--primary", accessible([255, 255, 255], 0, 4.6));
  root.style.setProperty("--primary-strong", accessible([255, 255, 255], 0, 5.2));
  root.style.setProperty("--primary-hover", accessible([255, 255, 255], 0, 5));
  root.style.setProperty("--primary-text", accessible(surface, dark ? 255 : 0, 4.7));
}

export function themeBootScript() {
  return `try{(${applyTheme.toString()})( (${sanitize.toString()})(JSON.parse(localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})||"null")) );}catch{}`;
}
