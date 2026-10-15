const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const bcrypt = require("bcryptjs");

async function resetPassword(db, username, password) {
  if (!username || typeof password !== "string" || password.length < 6) {
    throw new Error("아이디와 6자 이상의 새 비밀번호가 필요합니다.");
  }
  const user = await db.user.findUnique({ where: { username }, select: { id: true } });
  if (!user) throw new Error("해당 아이디의 계정이 없습니다. 아이디를 확인해 주세요.");
  const hash = await bcrypt.hash(password, 10);
  await db.user.update({ where: { id: user.id }, data: { password: hash } });
}

function hiddenPassword(prompt) {
  process.stdout.write(prompt);
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = error => {
      process.stdin.off("keypress", onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
      if (error) reject(error); else resolve(value);
    };
    const onKey = (text, key = {}) => {
      if (key.ctrl && key.name === "c") return finish(new Error("취소했습니다."));
      if (key.name === "return" || key.name === "enter") return finish();
      if (key.name === "backspace") { value = Array.from(value).slice(0, -1).join(""); return; }
      if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) value += text;
    };
    process.stdin.on("keypress", onKey);
  });
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("서버 PC의 터미널 또는 reset-password.bat에서 직접 실행해 주세요.");
  }
  const root = path.resolve(__dirname, "..");
  require("@next/env").loadEnvConfig(root);
  process.env.DATABASE_URL ||= `file:${path.join(root, "prisma/dev.db").replaceAll("\\", "/")}`;
  const url = process.env.DATABASE_URL;
  if (!url.startsWith("file:")) throw new Error("SQLite DB 설정을 확인해 주세요.");
  const target = url.slice(5);
  const dbPath = path.isAbsolute(target) ? target : path.resolve(root, "prisma", target);
  if (!fs.existsSync(dbPath)) throw new Error("기존 DB가 없습니다. 올바른 실행 폴더에서 실행해 주세요.");
  console.log("비밀번호 재설정 · 서버를 종료하고 DB를 백업한 뒤 진행하세요.");
  console.log(`대상 DB: ${dbPath}`);
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  const username = await new Promise(resolve => input.question("계정 아이디: ", answer => { input.close(); resolve(answer.trim()); }));
  const password = await hiddenPassword("새 비밀번호 (6자 이상, 화면에 표시되지 않음): ");
  const confirmation = await hiddenPassword("새 비밀번호 확인: ");
  if (password !== confirmation) throw new Error("두 비밀번호가 일치하지 않습니다. 변경하지 않았습니다.");
  const { PrismaClient } = require("@prisma/client");
  const db = new PrismaClient();
  try {
    await resetPassword(db, username, password);
    console.log("비밀번호를 변경했습니다. 서버를 다시 실행하고 새 비밀번호로 로그인하세요.");
    console.log("계정·권한·영상은 유지됩니다. 기존 로그인 세션은 즉시 해제되지 않습니다.");
  } finally {
    await db.$disconnect();
  }
}

module.exports = { resetPassword };
if (require.main === module) {
  main().catch(error => {
    // Prisma errors can contain query details; keep those out of the console.
    console.error(error.code || error.name === "PrismaClientInitializationError"
      ? "DB 연결·쓰기 작업에 실패했습니다. 서버 종료, DB 경로와 권한을 확인해 주세요."
      : error.message);
    process.exitCode = 1;
  });
}
