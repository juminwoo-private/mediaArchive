const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const since = Date.UTC(2026, 11, 9);
const until = Date.UTC(2026, 11, 10);
const owner = { id: "visitor", role: "USER", secretMode: true };

test("visit filters round-trip through library and playback return links", () => {
  const load = modules();
  const { EMPTY_FILTER, parseLibraryFilter, toLibraryQuery, filterAndSortMedia } = load("lib/media-filter");
  const { playbackLibraryReturn } = load("lib/library-navigation");
  const filter = { ...EMPTY_FILTER, visitVideos: { since, until, artistId: "a/b" } };
  const query = Object.fromEntries(new URLSearchParams(toLibraryQuery(filter, { from: "library" })));
  assert.deepEqual(parseLibraryFilter(query), filter);
  assert.equal(playbackLibraryReturn(query), "/library" + toLibraryQuery(filter));
  assert.equal(parseLibraryFilter({ visitSince: "NaN", visitUntil: String(until) }).visitVideos, undefined);
  const video = { title: "stage", viewCount: 0, type: "VIDEO", person: { id: "a/b", name: "Stage" } };
  const matching = { ...video, createdAt: new Date(until) };
  assert.deepEqual(filterAndSortMedia([
    { ...video, createdAt: new Date(since) },
    { ...video, createdAt: new Date(until + 1) },
    { ...matching, type: "IMAGE" },
    { ...matching, person: { name: "Stage", id: "another" } },
    matching,
  ], filter), [matching]);
});

test("summary counts use the same video window and visibility as artist and total links", async () => {
  const calls = [];
  const load = modules({
    "@/lib/prisma": { prisma: {
      media: { count: query => { calls.push(query); return 12; } },
      person: { findMany: query => { calls.push(query); return [{ id: "artist", name: "Stage", _count: { medias: 3 } }]; } },
      $transaction: queries => Promise.all(queries),
    } },
    "@/lib/media-files": {},
    "@/lib/media-storage": {},
    "@/lib/external-media": {},
    "@/lib/library-search": {},
    "@/lib/artist-follow": { followedArtistIds: userId => { assert.equal(userId, owner.id); return ["artist"]; } },
    "@/lib/api-auth": { getSessionUser: async () => owner },
  });
  const { GET } = load("app/api/visit/summary/route");
  const { libraryWhere } = load("lib/library-query");
  const { EMPTY_FILTER } = load("lib/media-filter");
  const request = new Request("http://localhost/api/visit/summary?since=" + since);
  const response = await GET(request);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const summary = await response.json();
  assert.deepEqual(summary.artists, [{ id: "artist", name: "Stage", count: 3 }]);
  assert.equal(summary.total, 12);
  const visitVideos = { since, until: summary.until };
  const totalWhere = libraryWhere({ ...EMPTY_FILTER, visitVideos }, owner);
  assert.deepEqual(calls[0].where, totalWhere);
  assert.deepEqual(calls[1].select._count.select.medias.where, totalWhere);
  assert.deepEqual(calls[1].where.id, { in: ["artist"] });
  const artistWhere = libraryWhere({ ...EMPTY_FILTER, visitVideos: { ...visitVideos, artistId: "artist" } }, owner);
  assert.deepEqual(artistWhere, { AND: [
    { AND: [{ deletedAt: null }, { OR: [{ isHidden: false }, { userId: owner.id }] }] },
    { type: "VIDEO", createdAt: { gt: new Date(since), lte: new Date(summary.until) }, personId: "artist" },
  ] });
  assert.deepEqual(libraryWhere({ ...EMPTY_FILTER, visitVideos }, null).AND[0], {
    AND: [{ deletedAt: null }, { isHidden: false }],
  });
  assert.equal((await GET(new Request("http://localhost/api/visit/summary"))).status, 400);
});

test("visit initialization is hydration-safe and duplicate startup cannot turn the first visit into a return visit", async t => {
  const session = new Map();
  const local = new Map();
  const install = (name, map) => {
    global[name] = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) };
    t.after(() => { delete global[name]; });
  };
  install("sessionStorage", session);
  install("localStorage", local);
  let onServer = true;
  const load = modules({ react: { useSyncExternalStore: (_subscribe, getSnapshot, getServerSnapshot) => (
    onServer ? getServerSnapshot() : getSnapshot()
  ) } });
  const { startVisit, useNewSince, GUEST_VISIT_OWNER } = load("lib/use-new-since");
  const fetch = t.mock.method(global, "fetch", async () => Response.json({ newSince: null }));
  startVisit("first");
  startVisit("first");
  assert.equal(fetch.mock.callCount(), 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(useNewSince("first"), null);
  onServer = false;
  assert.equal(useNewSince("first"), null);
  local.set("media-last-visit", String(since));
  startVisit(null);
  assert.equal(useNewSince(GUEST_VISIT_OWNER), since);
  assert.equal(useNewSince("first"), null);
  onServer = true;
  assert.equal(useNewSince(GUEST_VISIT_OWNER), null);
});
