import { PrismaClient } from "@prisma/client";

const globalForPrisma = global as unknown as { prisma: PrismaClient; sqliteConfigured?: boolean };

export const prisma =
  globalForPrisma.prisma || new PrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

if (process.env.DATABASE_URL?.startsWith("file:") && !globalForPrisma.sqliteConfigured) {
  globalForPrisma.sqliteConfigured = true;
  void (async () => {
    await prisma.$executeRawUnsafe("PRAGMA busy_timeout = 5000");
    await prisma.$executeRawUnsafe("PRAGMA synchronous = NORMAL");
    await prisma.$executeRawUnsafe("PRAGMA cache_size = -16000");
    await prisma.$executeRawUnsafe("PRAGMA temp_store = MEMORY");
  })().catch(() => {});
}
