const fs = require("node:fs");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");

// Prisma may rebuild indexed tables while applying the schema. SQLite triggers
// referring to those tables must be removed from the package snapshot first.
async function preparePackageSearch(databasePath) {
  const db = client(databasePath);
  try {
    const triggers = await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'library_search_*'");
    for (const { name } of triggers) {
      if (!/^library_search_[A-Za-z0-9_]+$/.test(name)) throw new Error("Unexpected search trigger name");
      await db.$executeRawUnsafe(`DROP TRIGGER "${name}"`);
    }
  } finally { await db.$disconnect(); }
}

// Search recreates its triggers on first use. Mark all rows dirty because the
// schema change ran without those triggers, even if the old index survived.
async function invalidatePackageSearch(databasePath) {
  const db = client(databasePath);
  try { await db.$executeRawUnsafe('INSERT OR IGNORE INTO "LibrarySearchDirty" (mediaId) SELECT id FROM "Media"'); }
  finally { await db.$disconnect(); }
}

function client(databasePath) {
  const target = path.resolve(databasePath);
  if (!fs.existsSync(target)) throw new Error("Package snapshot database is missing");
  return new PrismaClient({ datasources: { db: { url: `file:${target.replaceAll("\\", "/")}` } } });
}

if (require.main === module) {
  const [action, target] = process.argv.slice(2);
  if (!target || !["prepare", "invalidate"].includes(action)) throw new Error("Usage: package-search-index.cjs prepare|invalidate <package database>");
  (action === "prepare" ? preparePackageSearch(target) : invalidatePackageSearch(target))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { preparePackageSearch, invalidatePackageSearch };
