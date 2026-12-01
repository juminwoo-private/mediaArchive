import { frameHueAndLuminance } from "@/lib/frame-hue";

export type MoodColorId = "red" | "blue" | "purple" | "mint" | "dark";

export const MOOD_COLORS: readonly { id: MoodColorId; label: string; swatch: string }[] = [
  { id: "red", label: "체리 레드", swatch: "#e11d48" },
  { id: "blue", label: "사이버 블루", swatch: "#2563eb" },
  { id: "purple", label: "몽환 퍼플", swatch: "#7c3aed" },
  { id: "mint", label: "민트 브리즈", swatch: "#10b981" },
  { id: "dark", label: "블랙 시크", swatch: "#1f2430" },
];

export function classifyHueToMood(hue: number | null, avgLuminance = 0.5): MoodColorId {
  if (hue === null || !Number.isFinite(hue) || avgLuminance < 0.22) return "dark";
  if (hue >= 325 || hue < 42) return "red";
  if (hue >= 42 && hue < 175) return "mint";
  if (hue >= 175 && hue < 252) return "blue";
  return "purple";
}

export function sampleImageMood(img: HTMLImageElement): MoodColorId | null {
  try {
    const { hue, luminance } = frameHueAndLuminance(img);
    return classifyHueToMood(hue, luminance);
  } catch {
    return null;
  }
}

export function fallbackTextMood(title: string, tags: readonly string[] = []): MoodColorId {
  const joined = `${title} ${tags.join(" ")}`.toLowerCase();
  if (/레드|체리|핑크|로즈|red|cherry|pink|rose/.test(joined)) return "red";
  if (/블루|사이버|데님|스카이|y2k|blue|ocean|sky/.test(joined)) return "blue";
  if (/퍼플|보라|몽환|네온|라벤더|purple|violet|neon/.test(joined)) return "purple";
  if (/민트|그린|청량|여름|에메랄드|mint|green|summer/.test(joined)) return "mint";
  if (/블랙|시크|레더|다크|올블랙|black|dark|leather/.test(joined)) return "dark";

  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  return MOOD_COLORS[hash % MOOD_COLORS.length].id;
}
