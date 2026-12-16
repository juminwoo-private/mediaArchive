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
    const load = modules({ "@/lib/prisma": { prisma: db } });
    const { searchCommands } = load("lib/command-search.ts");
    const { queryLibrary } = load("lib/library-query.ts");
    const { EMPTY_FILTER } = load("lib/media-filter.ts");
    const { compileMediaSearch } = load("lib/korean-search.ts");
    const { loadPlayQueueWindow } = load("lib/play-queue.ts");

    await db.person.createMany({ data: [
      { id: "illit", name: "아일릿" }, { id: "fromis9", name: "fromis_9" }, { id: "itzy", name: "ITZY" },
    ] });
    const lastWeek = compileMediaSearch("지난주").created;
    const inLastWeek = new Date(lastWeek.from.getTime() + 86400_000);
    const beforeLastWeek = new Date(lastWeek.from.getTime() - 86400_000);
    await db.media.createMany({ data: [
      { id: "magnetic", title: "Magnetic", personId: "illit", height: 2160, createdAt: inLastWeek },
      { id: "low-res", title: "Magnetic", personId: "illit", height: 1080, createdAt: beforeLastWeek },
      { id: "we-go", title: "WE GO stage", personId: "fromis9", createdAt: lastWeek.until },
      { id: "itzy-new", title: "무대", personId: "itzy", createdAt: lastWeek.until },
      { id: "itzy-old", title: "라이브", personId: "itzy", createdAt: lastWeek.until },
      { id: "live", title: "Live", createdAt: lastWeek.until },
    ].map(media => ({ ...media, filePath: "fixture", type: "VIDEO", userId: owner.id })) });
    await db.watchProgress.create({ data: {
      userId: owner.id, mediaId: "itzy-old", position: 90, duration: 90, completed: true,
    } });
    // Rows written by the previous index version still need the new search keys.
    await db.librarySearchField.create({ data: { mediaId: "magnetic", slot: 0, text: "magnetic" } });
    for (const [q, expected] of [
      ["ㅇㅇㄹ 4K", ["magnetic"]],
      ["지난주 아일릿", ["magnetic"]],
      ["최근 일주일 아일릿", ["magnetic"]],
      ["ㅍㄹㅁㅅㄴㅇ 위고", ["we-go"]],
      ['"we go"|워너비 -직캠', ["we-go"]],
      ["안본 잇지", ["itzy-new"]],
      ["아이브", []],
    ]) {
      const quick = await searchCommands(q, owner);
      assert.deepEqual(quick.filter(result => result.kind === "media").map(result => result.href), expected.map(id => "/play/" + id), q);
      const library = await queryLibrary({ ...EMPTY_FILTER, q }, owner);
      assert.deepEqual(library.items.map(item => item.id), expected, q);
    }
    const queue = await loadPlayQueueWindow({ query: { q: "ILLIT 4K" }, user: owner });
    assert.deepEqual(queue.queue.items.map(item => item.id), ["magnetic"]);
    assert.deepEqual(await searchCommands("안본 잇지", null), []);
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
