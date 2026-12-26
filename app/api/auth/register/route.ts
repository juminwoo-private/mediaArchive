import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { login } from "@/lib/session";
import { registrationAllowed } from "@/lib/auth-policy";

class RegisterError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function POST(req: Request) {
  try {
    if (!await registrationAllowed()) return NextResponse.json({ error: "새 회원가입이 닫혀 있습니다. 관리자에게 문의해 주세요." }, { status: 403 });
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "올바른 요청 형식이 아닙니다." }, { status: 400 });
    }
    const { username, password } = body as Record<string, unknown>;

    if (typeof username !== "string" || typeof password !== "string" || !username.trim() || username.length > 64 || password.length < 8 || password.length > 200) {
      return NextResponse.json({ error: "아이디는 1~64자, 비밀번호는 8~200자로 입력하세요" }, { status: 400 });
    }

    // bcrypt 해시를 트랜잭션 전에 계산해 동시 가입 경합 창을 제거한다
    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.$transaction(async tx => {
      const userCount = await tx.user.count();
      if (userCount > 0) {
        const setting = await tx.settings.findUnique({ where: { key: "REGISTRATION_OPEN" } });
        if (setting?.value !== "true") {
          throw new RegisterError("새 회원가입이 닫혀 있습니다. 관리자에게 문의해 주세요.", 403);
        }
      }
      const existingUser = await tx.user.findUnique({ where: { username } });
      if (existingUser) {
        throw new RegisterError("Username already exists", 400);
      }
      return tx.user.create({
        data: {
          username,
          password: hashedPassword,
          role: userCount === 0 ? "ADMIN" : "USER",
        },
      });
    });

    await login(user);

    return NextResponse.json({ success: true, user: { id: user.id, username: user.username, role: user.role } });
  } catch (error: unknown) {
    if (error instanceof RegisterError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if ((error as { code?: string })?.code === "P2002") {
      return NextResponse.json({ error: "Username already exists" }, { status: 400 });
    }
    console.error("[api/auth/register POST]", error);
    return NextResponse.json({ error: "회원가입을 처리하지 못했습니다." }, { status: 500 });
  }
}
