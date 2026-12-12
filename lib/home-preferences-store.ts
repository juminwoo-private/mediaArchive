import { prisma } from "@/lib/prisma";
import { DEFAULT_HOME_PREFERENCES, normalizeHomePreferences } from "@/lib/home-preferences";

const settingsKey = (userId: string) => `HOME_PREFERENCES:${userId}`;

export async function getHomePreferences(userId?: string) {
  if (!userId) return DEFAULT_HOME_PREFERENCES;
  const item = await prisma.settings.findUnique({ where: { key: settingsKey(userId) } });
  try {
    return normalizeHomePreferences(JSON.parse(item?.value ?? "null"));
  } catch {
    return DEFAULT_HOME_PREFERENCES;
  }
}

export async function saveHomePreferences(userId: string, input: unknown) {
  const preferences = normalizeHomePreferences(input);
  const key = settingsKey(userId);
  const value = JSON.stringify(preferences);
  await prisma.settings.upsert({ where: { key }, create: { key, value }, update: { value } });
  return preferences;
}
