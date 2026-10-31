export const SUBTITLE_SOURCE_LANGUAGES = ["auto", "ja", "en", "zh"] as const;
export type SubtitleSourceLanguage = typeof SUBTITLE_SOURCE_LANGUAGES[number];
export function isSubtitleSourceLanguage(value: unknown): value is SubtitleSourceLanguage {
  return typeof value === "string" && (SUBTITLE_SOURCE_LANGUAGES as readonly string[]).includes(value);
}
