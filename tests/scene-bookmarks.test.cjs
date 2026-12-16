const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { Prisma } = require("@prisma/client");
const { modules } = require("./helpers.cjs");

const viewer = { id: "alice", role: "USER", username: "alice" };

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "Media" ("id" TEXT PRIMARY KEY);
    INSERT INTO "User" VALUES ('alice'), ('bob');
    INSERT INTO "Media" VALUES ('one'), ('two'), ('hidden');
  `);
  const rows = [
    { id: "one", title: "Local", filePath: "local.mp4", person: { id: "person-a", name: "A" } },
    { id: "two", title: "YouTube", filePath: "", person: { id: "person-b", name: "B" } },
    { id: "hidden", title: "Private", filePath: "private.mp4" },
  ];
  const sql = (statement, args) => Array.isArray(statement) ? Prisma.sql(statement, ...args) : statement;
  const values = query => query.values.map(value => typeof value === "boolean" ? Number(value) : value);
  let session = viewer;
  const load = modules({
    "@/lib/prisma": { prisma: {
      $executeRaw: async (statement, ...args) => {
        const query = sql(statement, args);
        db.prepare(query.sql).run(...values(query));
      },
      $queryRaw: async (statement, ...args) => {
        const query = sql(statement, args);
        return db.prepare(query.sql).all(...values(query));
      },
      media: {
        findFirst: async ({ where }) => rows.find(row => row.id === where.id && row.id !== "hidden") ?? null,
        findMany: async ({ where }) => rows.filter(row => where.id.in.includes(row.id) && row.id !== "hidden"),
      },
    } },
    "@/lib/api-auth": {
      getSessionUser: async () => session,
      unauthorized: () => new Response(null, { status: 401 }),
      forbidden: () => new Response(null, { status: 403 }),
      notFound: () => new Response(null, { status: 404 }),
    },
  });
  return {
    db,
    api: load("app/api/scene-bookmarks/route.ts"),
    bookmarks: load("lib/scene-bookmarks.ts"),
    session(user) { session = user; },
  };
}

const apiUrl = "http://local/api/scene-bookmarks";
const jsonRequest = (method, body) => new Request(apiUrl, { method, body: JSON.stringify(body) });

test("bookmark writes, imports and gallery reads are isolated and preserve exact fractions", async t => {
  const { api, bookmarks, session } = fixture(t);
  const save = { accountId: viewer.id, mediaId: "one", timeSec: 29.125, saved: true };
  const imported = await api.POST(jsonRequest("POST", { accountId: viewer.id, items: [
    { mediaId: "one", times: [0, 14] },
    { mediaId: "two", times: [3] },
    { mediaId: "hidden", times: [8] },
  ] }));
  assert.deepEqual(await imported.json(), { imported: ["one", "two"] });
  assert.deepEqual(await (await api.PUT(jsonRequest("PUT", save))).json(), { times: [0, 14, 29.125] });
  const gallery = await bookmarks.listSceneBookmarks(viewer);
  assert.deepEqual([...new Set(gallery.map(scene => scene.media.person.id))].sort(), ["person-a", "person-b"]);
  const response = await api.GET(new Request(apiUrl + "?mediaId=one&accountId=alice"));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { times: [0, 14, 29.125] });
  session({ ...viewer, id: "bob" });
  assert.equal((await api.PUT(jsonRequest("PUT", { ...save, saved: false }))).status, 403);
  assert.deepEqual(await bookmarks.listSceneBookmarks({ ...viewer, id: "bob" }), []);
  session({ ...viewer, secretMode: true });
  assert.equal((await api.GET(new Request(apiUrl + "?mediaId=one&accountId=alice"))).status, 403);
  assert.equal((await api.PUT(jsonRequest("PUT", save))).status, 403);
});

test("an old browser import cannot resurrect a removed bookmark", async t => {
  const { api, bookmarks, db } = fixture(t);
  const item = { accountId: viewer.id, mediaId: "one", timeSec: 14, saved: true };
  await api.PUT(jsonRequest("PUT", item));
  await api.PUT(jsonRequest("PUT", { ...item, saved: false }));
  await api.POST(jsonRequest("POST", { accountId: viewer.id, items: [{ mediaId: "one", times: [14] }] }));
  assert.deepEqual(await bookmarks.getBookmarkTimes(viewer.id, "one"), []);
  assert.equal(await bookmarks.hasSceneBookmark(viewer.id, "one", 14), false);
  await api.PUT(jsonRequest("PUT", item));
  assert.equal(await bookmarks.hasSceneBookmark(viewer.id, "one", 14), true);
  db.exec("DELETE FROM Media WHERE id = 'one'");
  assert.deepEqual(await bookmarks.getBookmarkTimes(viewer.id, "one"), []);
});

test("legacy migration leaves rejected and concurrently edited data in the owning browser", async t => {
  const before = { localStorage: global.localStorage, fetch: global.fetch };
  t.after(() => Object.assign(global, before));
  const legacy = {
    "media-archive:scene-bookmarks:alice:one": "0,2.5",
    "media-archive:scene-bookmarks:alice:two": "9",
    "media-archive:scene-bookmarks:alice:three": "8",
    "media-archive:scene-bookmarks:bob:one": "30",
  };
  global.localStorage = {
    ...legacy,
    getItem(key) { return this[key]; },
    removeItem(key) { delete this[key]; },
  };
  global.fetch = async (_input, init) => {
    const { accountId, items } = JSON.parse(init.body);
    assert.equal(accountId, "alice");
    assert.deepEqual(items, [{ mediaId: "one", times: [0, 2.5] }, { mediaId: "two", times: [9] }, { mediaId: "three", times: [8] }]);
    global.localStorage["media-archive:scene-bookmarks:alice:three"] += ",10";
    return Response.json({ imported: ["one", "three"] });
  };
  const { migrateSceneBookmarks } = modules({})("lib/use-scene-bookmarks.ts");
  assert.equal(await migrateSceneBookmarks("alice"), true);
  assert.equal(localStorage["media-archive:scene-bookmarks:alice:one"], undefined);
  assert.equal(localStorage["media-archive:scene-bookmarks:alice:two"], "9");
  assert.equal(localStorage["media-archive:scene-bookmarks:alice:three"], "8,10");
  assert.equal(localStorage["media-archive:scene-bookmarks:bob:one"], "30");
  global.fetch = async () => new Response(null, { status: 500 });
  await assert.rejects(migrateSceneBookmarks("alice"));
  assert.equal(localStorage["media-archive:scene-bookmarks:alice:two"], "9");
});

test("scene links jump to the exact offset and lead back to the filtered gallery", () => {
  const { scenePlaybackHref } = modules({})("lib/scene-bookmark-data.ts");
  const gallery = "/history?tab=scenes&person=person-1&page=2";
  const url = new URL(scenePlaybackHref("media-1", 42.125, gallery), "http://local");
  assert.equal(url.pathname, "/play/media-1");
  assert.equal(url.searchParams.get("t"), "42.125");
  assert.equal(url.searchParams.get("return"), gallery);
});

test("frame requests are serialized and stale account or removed scene requests never capture", async () => {
  let active = 0;
  let peak = 0;
  const captures = [];
  const getFrame = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => viewer,
      unauthorized: () => new Response(null, { status: 401 }),
      forbidden: () => new Response(null, { status: 403 }),
      notFound: () => new Response(null, { status: 404 }),
    },
    "@/lib/outfit-capture": { captureOutfitFrame: async (filePath, time) => {
      captures.push([filePath, time]);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return Buffer.from([0xff, 0xd8]);
    } },
    "@/lib/scene-bookmarks": {
      findBookmarkMedia: async (_user, id) => ({ id, filePath: id + ".mp4" }),
      hasSceneBookmark: async (accountId, _mediaId, time) => accountId === "alice" && time > 0,
    },
  })("app/api/scene-bookmarks/frame/route.ts").GET;
  const frame = (accountId, mediaId, time) => getFrame(new Request(apiUrl + "/frame?" + new URLSearchParams({ accountId, mediaId, t: time })));
  const requests = await Promise.all([
    frame("alice", "one", 29.125),
    frame("alice", "two", 3),
    frame("bob", "one", 29.125),
    frame("alice", "one", 0),
  ]);
  assert.deepEqual(requests.map(response => response.status), [200, 200, 403, 404]);
  assert.equal(requests[0].headers.get("cache-control"), "private, no-store");
  assert.equal(peak, 1);
  assert.deepEqual(captures, [["one.mp4", 29.125], ["two.mp4", 3]]);
});
