import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { login } from "@/lib/session";
import { consumeLoginAttempt, clearLoginAttempts } from "@/lib/auth-policy";

export async function POST(req: Request) {
  try {
    const { username, password } = await req.json();

    if (typeof username !== "string" || typeof password !== "string" || !username || !password || username.length > 64 || password.length > 200) {
      return NextResponse.json({ error: "Username and password are required" }, { status: 400 });
    }

    const retry = consumeLoginAttempt(username);
    if (retry) return NextResponse.json({ error: "로그인 시도가 많습니다. 잠시 뒤 다시 시도해 주세요." }, { status: 429, headers: { "Retry-After": String(retry) } });

    const user = await prisma.user.findUnique({
      where: { username }
    });

    if (!user) {
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }

    await login(user);
    clearLoginAttempts(username);

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
