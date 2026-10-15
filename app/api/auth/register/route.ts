import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { login } from "@/lib/session";
import { registrationAllowed } from "@/lib/auth-policy";

export async function POST(req: Request) {
  try {
    if (!await registrationAllowed()) return NextResponse.json({ error: "새 회원가입이 닫혀 있습니다. 관리자에게 문의해 주세요." }, { status: 403 });
    const { username, password } = await req.json();

    if (typeof username !== "string" || typeof password !== "string" || !username.trim() || username.length > 64 || password.length < 8 || password.length > 200) {
      return NextResponse.json({ error: "아이디는 1~64자, 비밀번호는 8~200자로 입력하세요" }, { status: 400 });
    }

    const existingUser = await prisma.user.findUnique({
      where: { username }
    });

    if (existingUser) {
      return NextResponse.json({ error: "Username already exists" }, { status: 400 });
    }

    // First user becomes ADMIN, rest become USER
    const userCount = await prisma.user.count();
    const role = userCount === 0 ? "ADMIN" : "USER";

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        username,
        password: hashedPassword,
        role
      }
    });

    await login(user);

    return NextResponse.json({ success: true, user: { id: user.id, username: user.username, role: user.role } });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
