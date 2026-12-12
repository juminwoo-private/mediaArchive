const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");

test("command search filters private and deleted rows before returning results or previews", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "archive-command-search-"));
  const db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  try {
    const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
    for (const statement of sql.split(";").map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    const owner = { id: "owner", username: "owner", role: "USER" };
    const other = { id: "other", username: "other", role: "USER" };
    await db.user.createMany({ data: [owner, other].map(user => ({ ...user, password: "fixture" })) });
    await db.person.createMany({ data: [
      { id: "artist", name: "아이유 (IU)" },
      { id: "secret-artist", name: "아이유 비공개" },
    ] });
    await db.tag.createMany({ data: [
      { id: "tag", name: "아이유 라이브" },
      { id: "secret-tag", name: "아이유 비공개" },
    ] });
    await db.media.createMany({ data: [
      { id: "visible", title: "아이유 공개", personId: "artist" },
      { id: "hidden", title: "아이유 비공개", personId: "secret-artist", isHidden: true },
      { id: "trash", title: "아이유 휴지통", deletedAt: new Date() },
    ].map(media => ({ ...media, filePath: "private-path", thumbnailPath: media.id + ".jpg", type: "VIDEO", userId: owner.id })) });
    await db.mediaTag.createMany({ data: [{ tagId: "tag", mediaId: "visible" }, { tagId: "secret-tag", mediaId: "hidden" }] });
    await db.playlist.createMany({ data: [
      { id: "owner-list", name: "아이유 내 목록", userId: owner.id },
      { id: "other-list", name: "아이유 다른 목록", userId: other.id },
    ] });
    await db.playlistItem.createMany({ data: [
      { playlistId: "owner-list", mediaId: "hidden", position: 0 },
      { playlistId: "owner-list", mediaId: "visible", position: 1 },
    ] });
    const { searchCommands } = modules({ "@/lib/prisma": { prisma: db } })("lib/command-search.ts");
    const visitor = await searchCommands("아이유", null);
    assert.deepEqual(visitor.map(result => result.kind), ["person", "media", "tag"]);
    assert.ok(visitor.every(result => result.image.includes("id=visible")));
    assert.ok(!JSON.stringify(visitor).includes("private-path"));
    const ordinary = await searchCommands("아이유", owner);
    assert.deepEqual(ordinary.filter(result => result.kind === "playlist").map(result => result.href), ["/playlists/owner-list"]);
    assert.ok(ordinary.find(result => result.kind === "playlist").image.includes("id=visible"));
    const privateResults = await searchCommands("아이유", { ...owner, secretMode: true });
    assert.ok(privateResults.some(result => result.href === "/play/hidden"));
    assert.ok(privateResults.find(result => result.kind === "playlist").image.includes("id=hidden"));
    assert.ok(!privateResults.some(result => result.href === "/play/trash"));
    const otherPrivateResults = await searchCommands("아이유", { ...other, secretMode: true });
    assert.ok(!otherPrivateResults.some(result => result.href === "/play/hidden"));
    assert.ok(!otherPrivateResults.some(result => result.href === "/playlists/owner-list"));
    assert.deepEqual((await searchCommands("#ㅇㅇㅇ", null)).map(result => result.kind), ["tag"]);
    assert.ok((await searchCommands("IU", null)).some(result => result.href === "/persons/artist"));
  } finally {
    await db.$disconnect();
    rmSync(folder, { recursive: true, force: true });
  }
});
