import { jwtVerify, SignJWT, type JWTPayload } from "jose";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";

const secretKey = process.env.JWT_SECRET || "super_secret_key_for_local_dev";
const key = new TextEncoder().encode(secretKey);
export const SECRET_MODE_COOKIE = "secret-mode";

const sessionHash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function isSecretMode(sessionToken: string, modeToken?: string): Promise<boolean> {
  if (!modeToken) return false;
  try {
    const mode = await decrypt(modeToken);
    return mode.kind === "secret-mode" && mode.sessionHash === sessionHash(sessionToken);
  } catch { return false; }
}

export async function setSecretMode(enabled: boolean) {
  const store = await cookies();
  const token = store.get("session")?.value;
  if (!token || !await getSession()) throw new Error("로그인이 필요합니다");
  if (!enabled) { store.delete(SECRET_MODE_COOKIE); return; }
  store.set(SECRET_MODE_COOKIE, await encrypt({ kind: "secret-mode", sessionHash: sessionHash(token) }), {
    httpOnly: true, path: "/", secure: false, sameSite: "lax",
  });
}

export async function encrypt(payload: JWTPayload) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(key);
}

export async function decrypt(input: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(input, key, {
    algorithms: ["HS256"],
  });
  return payload;
}

export async function login(user: { id: string; username: string; role: string }) {
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const session = await encrypt({ id: user.id, username: user.username, role: user.role, expires });

  const cookieStore = await cookies();
  cookieStore.delete(SECRET_MODE_COOKIE);
  cookieStore.set("session", session, {
    expires,
    httpOnly: true,
    path: "/",
    secure: false,
    sameSite: "lax"
  });
}

export async function logout() {
  const cookieStore = await cookies();
  cookieStore.delete(SECRET_MODE_COOKIE);
  cookieStore.set("session", "", { expires: new Date(0), path: "/" });
}

export async function getSession() {
  const cookieStore = await cookies();
  const session = cookieStore.get("session")?.value;
  if (!session) return null;
  try {
    const payload = await decrypt(session);
    if (typeof payload.id !== "string" || typeof payload.username !== "string" || typeof payload.role !== "string") return null;
    return { ...payload, id: payload.id, username: payload.username, role: payload.role, secretMode: await isSecretMode(session, cookieStore.get(SECRET_MODE_COOKIE)?.value) };
  } catch {
    return null;
  }
}
