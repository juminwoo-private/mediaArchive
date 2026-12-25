import os from "node:os";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { leaseProcessAlive } from "@/scripts/lease-process.cjs";

type Lease = { owner: string; pid: number; host: string; root: string; port: string; expiresAt: number };
const globalRuntime = globalThis as unknown as { __archiveRuntime?: { owner: string; ready?: Promise<void>; timer?: ReturnType<typeof setInterval> } };
const state = globalRuntime.__archiveRuntime ??= { owner: randomUUID() };

export async function claimServerLease(db: typeof prisma, identity: Omit<Lease, "expiresAt">, now = Date.now(), isAlive = leaseProcessAlive) {
  await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "RuntimeLease" (id TEXT PRIMARY KEY, owner TEXT NOT NULL, pid INTEGER NOT NULL, host TEXT NOT NULL, root TEXT NOT NULL, port TEXT NOT NULL, expiresAt REAL NOT NULL)');
  const values = [identity.owner, identity.pid, identity.host, identity.root, identity.port, now + 30_000];
  let acquired = await db.$executeRawUnsafe('INSERT OR IGNORE INTO "RuntimeLease" (id, owner, pid, host, root, port, expiresAt) VALUES (\'server\', ?, ?, ?, ?, ?, ?)', ...values);
  if (acquired) return;
  const previous = (await db.$queryRawUnsafe<Lease[]>('SELECT * FROM "RuntimeLease" WHERE id=\'server\''))[0];
  if (previous?.owner === identity.owner) return;
  if (previous && (previous.host === identity.host ? (previous.pid === identity.pid || !isAlive(previous.pid, previous.expiresAt)) : previous.expiresAt < now)) {
    acquired = await db.$executeRawUnsafe('UPDATE "RuntimeLease" SET owner=?, pid=?, host=?, root=?, port=?, expiresAt=? WHERE id=\'server\' AND owner=?', ...values, previous.owner);
  }
  if (!acquired) throw new Error(`같은 라이브러리 서버가 이미 실행 중입니다 (${previous?.root}, 포트 ${previous?.port}). 기존 서버를 종료한 뒤 다시 실행해 주세요.`);
}

/** Claim one server per database, including across ports and code directories. */
export function ensureServerOwnership(): Promise<void> {
  state.ready ??= (async () => {
    await claimServerLease(prisma, { owner: state.owner, pid: process.pid, host: os.hostname(), root: process.cwd(), port: process.env.PORT || "3000" });
    state.timer = setInterval(() => {
      void prisma.$executeRawUnsafe('UPDATE "RuntimeLease" SET expiresAt=? WHERE id=\'server\' AND owner=?', Date.now() + 30_000, state.owner)
        .then(changed => { if (changed !== 1) { console.error("서버 작업 소유권을 잃어 중복 처리를 중지합니다."); process.exit(1); } })
        .catch(error => console.error("서버 상태 갱신 실패:", error instanceof Error ? error.message : error));
    }, 10_000);
    state.timer.unref();
  })().catch(error => { state.ready = undefined; throw error; });
  return state.ready;
}

export async function serverLeaseInfo() {
  try { return (await prisma.$queryRawUnsafe<Lease[]>('SELECT * FROM "RuntimeLease" WHERE id=\'server\''))[0] ?? null; }
  catch { return null; }
}
