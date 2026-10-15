import { prisma } from "@/lib/prisma";
type Attempt = { count: number; until: number };
const host = globalThis as unknown as { __archiveAuthAttempts?: Map<string, Attempt> };
const attempts = host.__archiveAuthAttempts ??= new Map();
export function consumeLoginAttempt(username: string, now = Date.now()) {
  const keys = ["all", "user:" + username.normalize("NFC").toLowerCase()];
  for (const key of keys) {
    const value = attempts.get(key);
    if (value && value.until > now && value.count >= (key === "all" ? 100 : 10)) return Math.ceil((value.until - now) / 1000);
  }
  for (const key of keys) {
    const old = attempts.get(key);
    const value = old && old.until > now ? old : { count: 0, until: now + 15 * 60_000 };
    value.count++; attempts.set(key, value);
  }
  if (attempts.size > 5000) for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
  return 0;
}
export function clearLoginAttempts(username: string) { attempts.delete("user:" + username.normalize("NFC").toLowerCase()); }
export async function registrationAllowed() {
  if (await prisma.user.count() === 0) return true;
  return (await prisma.settings.findUnique({ where: { key: "REGISTRATION_OPEN" } }))?.value === "true";
}
