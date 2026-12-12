CREATE TABLE IF NOT EXISTS "PersonCollectionRule" (
  "personId" TEXT NOT NULL PRIMARY KEY REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ownerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "config" TEXT NOT NULL, "cursor" TEXT NOT NULL, "nextAt" TEXT, "lastAt" TEXT,
  "lease" TEXT, "leaseUntil" TEXT, "note" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "PersonCollectionItem" (
  "personId" TEXT NOT NULL REFERENCES "PersonCollectionRule"("personId") ON DELETE CASCADE ON UPDATE CASCADE,
  "videoId" TEXT NOT NULL, "status" TEXT NOT NULL, "payload" TEXT NOT NULL, "actionAt" TEXT NOT NULL,
  PRIMARY KEY ("personId", "videoId")
);
CREATE INDEX IF NOT EXISTS "PersonCollectionItem_personId_status_actionAt_idx"
ON "PersonCollectionItem"("personId", "status", "actionAt");
