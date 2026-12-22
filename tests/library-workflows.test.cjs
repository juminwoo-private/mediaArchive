const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const { modules, root } = require("./helpers.cjs");
let db, folder, load, owner;
const savedMediaDirectory = process.env.MEDIA_ARCHIVE_MEDIA_DIR;
test.before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "archive-workflows-"));
  process.env.MEDIA_ARCHIVE_MEDIA_DIR = folder;
  db = new PrismaClient({ datasources: { db: { url: "file:" + path.join(folder, "test.db").replaceAll("\\", "/") } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8" });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  owner = { id: "owner", username: "owner", role: "ADMIN" };
  for (const id of ["owner", "other"]) await db.user.create({ data: { id, username: id, role: id === "owner" ? "ADMIN" : "USER", password: "test" } });
  await db.person.create({ data: { id: "person", name: "Artist" } }); await db.tag.create({ data: { id: "tag", name: "Live" } });
  const now = Date.now();
  await db.media.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ id: "video-" + i, title: (i % 3 ? "Alpha" : "Beta") + (i % 7 ? "" : " bad") + i, type: "VIDEO", filePath: path.join(folder, "missing", i + ".mp4"), userId: i % 2 ? "owner" : "other", personId: i % 3 ? "person" : null, createdAt: new Date(now - i * 3600_000), fileSize: i + 5, height: i % 4 ? 1080 : null, isHidden: i % 10 === 0, memo: i % 11 ? null : "special memo" })) });
  await db.mediaTag.createMany({ data: [1, 2, 3, 4, 5].map(i => ({ mediaId: "video-" + i, tagId: "tag" })) });
  await db.mediaMarker.create({ data: { mediaId: "video-11", label: "hook scene", startSec: 10, endSec: 15 } });
  for (const [id, position, completed] of [["video-1", 20, false], ["video-2", 2, false], ["video-3", 100, true]]) await db.watchProgress.create({ data: { userId: owner.id, mediaId: id, position, duration: 100, completed } });
  await db.favorite.create({ data: { userId: owner.id, mediaId: "video-1" } });
  await db.settings.create({ data: { key: "DOWNLOAD_PATH", value: folder } });
  load = modules({ "@/lib/prisma": { prisma: db }, "@/lib/media-probe": { probeMediaInfo: async file => ({ fileSize: fs.statSync(file).size, durationSec: 10, width: 100, height: 100 }) } });
});
test.after(async () => { await db.$disconnect(); fs.rmSync(folder, { recursive: true, force: true }); if (savedMediaDirectory === undefined) delete process.env.MEDIA_ARCHIVE_MEDIA_DIR; else process.env.MEDIA_ARCHIVE_MEDIA_DIR = savedMediaDirectory; });

test("영상 1,000개에서 서버 검색·정렬·페이지가 기존 조건과 일치하고 필요한 필드만 반환한다", async () => {
  const query = load("lib/library-query.ts"), filters = load("lib/media-filter.ts"), visibility = load("lib/media-visibility.ts");
  const state = await load("lib/library-data.ts").getUserMediaState(owner.id);
  const all = (await db.media.findMany({ where: visibility.visibleMediaWhere(owner), include: { person: true, tags: { include: { tag: true } }, markers: true }, orderBy: { createdAt: "desc" } })).map(m => ({ ...m, isFavorite: state.favorites.has(m.id), watchState: load("lib/library-data.ts").watchState(state.progress.get(m.id)) }));
  const cases = [{}, { q: "ALPHA -bad" }, { q: "special|hook" }, { q: '"special memo"' }, { person: "Artist", tag: "Live" }, { watched: "watching" }, { watched: "unwatched" }, { watched: "watched" }, { fav: true }, { res: "fhd", sort: "height_asc" }, { days: 7 }];
  for (const extra of cases) {
    const filter = { ...filters.EMPTY_FILTER, ...extra };
    const expected = filters.filterAndSortMedia(all, filter);
    const result = await query.queryLibrary(filter, owner, 1, 24);
    assert.equal(result.total, expected.length, JSON.stringify(extra));
    assert.deepEqual(result.items.map(m => m.id), expected.slice(0, 24).map(m => m.id), JSON.stringify(extra));
    assert.ok(result.items.every(m => !Object.hasOwn(m, "lyrics") && !Object.hasOwn(m, "filePath")));
  }
  const second = await query.queryLibrary(filters.EMPTY_FILTER, owner, 2, 24);
  assert.deepEqual(second.items.map(m => m.id), all.slice(24, 48).map(m => m.id));
  assert.equal(second.items.length, 24); assert.equal(second.total, 900);
});

test("스마트 조건은 계정별로 저장·조회·삭제되며 날짜·시청 조건을 보존한다", async () => {
  const views = load("lib/saved-views.ts");
  await views.saveView(owner.id, "최근 미시청", "?person=Artist&watched=unwatched&days=7");
  assert.equal((await views.savedViews(owner.id)).length, 1); assert.equal((await views.savedViews("other")).length, 0);
  assert.match((await views.savedViews(owner.id))[0].query, /days=7/);
  await views.removeView("other", "최근 미시청"); assert.equal((await views.savedViews(owner.id)).length, 1);
  await views.removeView(owner.id, "최근 미시청"); assert.equal((await views.savedViews(owner.id)).length, 0);
});

test("영상 선택 없이 빈 재생목록을 생성·조회하고 나중에 영상을 담을 수 있다", async () => {
  let currentUser = null;
  const apiLoad = modules({
    '@/lib/prisma': { prisma: db },
    '@/lib/api-auth': {
      getSessionUser: async () => currentUser,
      unauthorized: () => Response.json({ error: '로그인 필요' }, { status: 401 }),
      notFound: error => Response.json({ error }, { status: 404 }),
    },
  });
  const api = apiLoad('app/api/playlists/route.ts');
  const post = name => api.POST(new Request('http://local/api/playlists', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }));
  const get = async () => (await (await api.GET(new Request('http://local/api/playlists'))).json()).playlists;
  let id;
  try {
    assert.equal((await post('새 목록')).status, 401);
    currentUser = { ...owner, id: 'other', role: 'USER' };
    assert.equal((await post('   ')).status, 400);
    const response = await post('  나중에 담을 목록  ');
    assert.equal(response.status, 201);
    const { playlist } = await response.json();
    id = playlist.id;
    assert.equal(playlist.name, '나중에 담을 목록'); assert.equal(playlist.count, 0);
    const stored = await db.playlist.findUnique({ where: { id }, include: { items: true } });
    assert.equal(stored.userId, 'other'); assert.equal(stored.items.length, 0);
    assert.equal((await get()).find(p => p.id === id).count, 0);
    currentUser = owner;
    assert.ok(!(await get()).some(p => p.id === id));
    currentUser = { ...owner, id: 'other', role: 'USER' };
    const itemsApi = apiLoad('app/api/playlists/[id]/items/route.ts');
    const added = await itemsApi.POST(new Request(`http://local/api/playlists/${id}/items`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mediaId: 'video-1' }) }), { params: Promise.resolve({ id }) });
    assert.equal(added.status, 200);
    assert.equal((await added.json()).added, 1);
    assert.equal((await get()).find(p => p.id === id).count, 1);
  } finally {
    if (id) await db.playlist.delete({ where: { id } });
  }
});

test("재생목록 내 보관함 검색은 소유권·숨김 권한을 지키고 검색과 페이지 이동을 지원한다", async () => {
  let currentUser = null;
  const apiLoad = modules({
    '@/lib/prisma': { prisma: db },
    '@/lib/api-auth': {
      getSessionUser: async () => currentUser,
      unauthorized: () => Response.json({ error: '로그인 필요' }, { status: 401 }),
      notFound: error => Response.json({ error }, { status: 404 }),
    },
  });
  const api = apiLoad('app/api/playlists/[id]/candidates/route.ts');
  const playlist = await db.playlist.create({ data: { name: '검색 검증', userId: owner.id } });
  const get = query => api.GET(new Request(`http://local/api/playlists/${playlist.id}/candidates?${query}`), { params: Promise.resolve({ id: playlist.id }) });
  await db.media.createMany({ data: [
    { id: 'candidate-public', title: '고유검색 라이브', type: 'VIDEO', filePath: 'fixture', userId: owner.id, personId: 'person', thumbnailPath: 'https://example.com/p.jpg', durationSec: 42 },
    { id: 'candidate-hidden', title: '고유검색 비공개', type: 'VIDEO', filePath: 'fixture', userId: owner.id, isHidden: true },
    { id: 'candidate-trash', title: '고유검색 삭제됨', type: 'VIDEO', filePath: 'fixture', userId: owner.id, deletedAt: new Date() },
  ] });
  try {
    assert.equal((await get('q=고유검색')).status, 401);
    currentUser = { ...owner, id: 'other', role: 'USER' };
    assert.equal((await get('q=고유검색')).status, 404);
    currentUser = owner;
    let data = await (await get('q=고유검색')).json();
    assert.equal(data.total, 1);
    assert.deepEqual(data.items[0], { id: 'candidate-public', title: '고유검색 라이브', thumb: 'https://example.com/p.jpg', durationSec: 42, personName: 'Artist' });
    data = await (await get('page=2')).json();
    assert.equal(data.page, 2); assert.equal(data.items.length, 24); assert.ok(data.total > 24);
    currentUser = { ...owner, secretMode: true };
    data = await (await get('q=고유검색')).json();
    assert.deepEqual(new Set(data.items.map(item => item.id)), new Set(['candidate-public', 'candidate-hidden']));
  } finally {
    await db.playlist.delete({ where: { id: playlist.id } });
    await db.media.deleteMany({ where: { id: { startsWith: 'candidate-' } } });
  }
});

test("스마트 카드의 표지·영상 수는 시청 상태에 따라 갱신되고 숨김·휴지통·다른 계정 목록을 제외한다", async () => {
  const views = load('lib/saved-views.ts'), smart = load('lib/smart-playlists.ts');
  await db.media.createMany({ data: [
    { id: 'smart-visible', title: 'smartcase public', type: 'VIDEO', filePath: 'fixture', thumbnailPath: 'https://example.com/public.webp', userId: owner.id },
    { id: 'smart-hidden', title: 'smartcase private', type: 'VIDEO', filePath: 'fixture', thumbnailPath: 'https://example.com/private.webp', userId: owner.id, isHidden: true },
    { id: 'smart-trash', title: 'smartcase trash', type: 'VIDEO', filePath: 'fixture', userId: owner.id, deletedAt: new Date() },
  ] });
  await views.saveView(owner.id, '동적 카드 검증', '?q=smartcase&watched=unwatched');
  const id = (await views.savedViews(owner.id)).find(v => v.name === '동적 카드 검증').id;
  try {
    let card = (await smart.smartPlaylistSummaries(owner)).find(v => v.id === id);
    assert.equal(card.count, 1); assert.equal(card.firstMediaId, 'smart-visible'); assert.deepEqual(card.covers, ['https://example.com/public.webp']);
    assert.deepEqual(await smart.smartPlaylistSummaries({ ...owner, id: 'other' }), []);
    await db.watchProgress.create({ data: { userId: owner.id, mediaId: 'smart-visible', completed: true, position: 100, duration: 100 } });
    card = (await smart.smartPlaylistSummaries(owner)).find(v => v.id === id);
    assert.equal(card.count, 0); assert.deepEqual(card.covers, []); assert.equal(card.firstMediaId, null);
    assert.equal(card.name, '동적 카드 검증');
    card = (await smart.smartPlaylistSummaries({ ...owner, secretMode: true })).find(v => v.id === id);
    assert.equal(card.count, 1); assert.equal(card.firstMediaId, 'smart-hidden');
    await db.media.create({ data: { id: 'smart-new', title: 'smartcase new', type: 'VIDEO', filePath: 'fixture', userId: owner.id } });
    card = (await smart.smartPlaylistSummaries(owner)).find(v => v.id === id);
    assert.equal(card.count, 1); assert.equal(card.firstMediaId, 'smart-new');
  } finally {
    await views.removeView(owner.id, '동적 카드 검증');
    await db.media.deleteMany({ where: { id: { startsWith: 'smart-' } } });
  }
});

test("스마트 목록 수정 API는 ID를 유지하고 이름·전체 조건을 변경하며 다른 계정·중복 이름을 보호한다", async () => {
  const views = load('lib/saved-views.ts');
  await views.saveView(owner.id, '수정 전', '?person=Artist');
  await views.saveView(owner.id, '중복 이름', '?watched=watched');
  const id = (await views.savedViews(owner.id)).find(v => v.name === '수정 전').id;
  let currentUser = null;
  const api = modules({ '@/lib/prisma': { prisma: db }, '@/lib/api-auth': { getSessionUser: async () => currentUser, unauthorized: () => Response.json({ error: '로그인 필요' }, { status: 401 }) } })('app/api/library/views/route.ts');
  const patch = body => api.PATCH(new Request('http://local/api/library/views', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  try {
    assert.equal((await patch({ id, name: '수정 후', query: '' })).status, 401);
    currentUser = { ...owner, id: 'other' };
    assert.equal((await patch({ id, name: '가로채기', query: '' })).status, 404);
    currentUser = owner;
    const query = '?person=Artist&q=Alpha&tag=Live&watched=watching&fav=1&res=uhd&days=14&sort=height_asc';
    const response = await patch({ id, name: '수정 후', query });
    assert.equal(response.status, 200);
    const updated = (await response.json()).views.find(v => v.id === id);
    assert.equal(updated.name, '수정 후');
    for (const [key, value] of new URLSearchParams(query)) assert.equal(new URLSearchParams(updated.query).get(key), value);
    assert.equal((await patch({ id, name: '중복 이름', query: '' })).status, 400);
    assert.equal((await views.savedViews(owner.id)).find(v => v.id === id).name, '수정 후');
    assert.equal((await patch({ id, name: '', query: '' })).status, 400);
  } finally {
    await views.removeView(owner.id, '수정 전'); await views.removeView(owner.id, '수정 후'); await views.removeView(owner.id, '중복 이름');
  }
});

test("서버 검색은 Unicode 대소문자·NFC·제외 조건을 기존 검색과 동일하게 처리한다", async () => {
  const query = load("lib/library-query.ts"), filters = load("lib/media-filter.ts");
  await db.media.createMany({ data: [
    { id: "unicode-title", title: "CAFÉ concert", type: "VIDEO", filePath: "fixture", userId: owner.id },
    { id: "unicode-memo", title: "memo fixture", memo: "ÉTÉ vacation", type: "VIDEO", filePath: "fixture", userId: owner.id },
    { id: "unicode-nfd", title: "한글 공연".normalize("NFD"), type: "VIDEO", filePath: "fixture", userId: owner.id },
    { id: "unicode-hidden", title: "CAFÉ hidden", type: "VIDEO", filePath: "fixture", userId: owner.id, isHidden: true },
  ] });
  try {
    const all = await db.media.findMany({ where: { isHidden: false, deletedAt: null }, include: { person: true, tags: { include: { tag: true } }, markers: true }, orderBy: { createdAt: "desc" } });
    for (const q of ["CAFÉ", "été", "한글", "cafe", "-café", "café|été"]) {
      const filter = { ...filters.EMPTY_FILTER, q };
      const expected = filters.filterAndSortMedia(all, filter);
      const result = await query.queryLibrary(filter, owner, 1, 24);
      assert.equal(result.total, expected.length, q);
      assert.deepEqual(new Set(result.items.map(m => m.id)), new Set(expected.slice(0, 24).map(m => m.id)), q);
    }
  } finally { await db.media.deleteMany({ where: { id: { startsWith: "unicode-" } } }); }
});

test("폴더 미리보기는 일반 모드의 숨긴 원본·경로 별칭·휴지통을 차단하고 시크릿 모드 권한을 유지한다", async () => {
  const local = load("lib/local-import.ts");
  const privateFile = path.join(folder, "hidden-private.mp4"), trashFile = path.join(folder, "trash.mp4"), publicFile = path.join(folder, "public-fixture.mp4");
  for (const file of [privateFile, trashFile, publicFile]) fs.writeFileSync(file, "fixture");
  await db.media.createMany({ data: [
    { id: "scan-private", title: "private", type: "VIDEO", filePath: "/media/hidden-private.mp4", userId: owner.id, isHidden: true },
    { id: "scan-trash", title: "trash", type: "VIDEO", filePath: trashFile, userId: owner.id, deletedAt: new Date() },
    { id: "scan-public", title: "public", type: "VIDEO", filePath: publicFile, userId: owner.id },
  ] });
  try {
    const normal = await local.scanLocalFolder(folder, owner);
    assert.ok(normal.items.some(i => i.path === publicFile));
    assert.ok(!normal.items.some(i => i.path === privateFile || i.path === trashFile));
    const secret = await local.scanLocalFolder(folder, { ...owner, secretMode: true });
    assert.ok(secret.items.some(i => i.path === privateFile && i.status === "registered"));
    assert.ok(!secret.items.some(i => i.path === trashFile));
    await assert.rejects(local.scanLocalFolder(folder, { ...owner, role: "USER" }));
  } finally {
    await db.media.deleteMany({ where: { id: { startsWith: "scan-" } } });
    for (const file of [privateFile, trashFile, publicFile]) fs.unlinkSync(file);
  }
});

test("정규화 검색 색인은 제목·메모·인물·태그·구간의 추가·수정·삭제를 반영한다", async () => {
  const query = load("lib/library-query.ts"), filters = load("lib/media-filter.ts");
  const count = async q => (await query.queryLibrary({ ...filters.EMPTY_FILTER, q }, owner)).total;
  await db.person.create({ data: { id: "search-person", name: "ÉLODIE" } });
  await db.tag.create({ data: { id: "search-tag", name: "ÜBER" } });
  await db.media.create({ data: { id: "search-updates", title: "CAFÉ", memo: "ÉTÉ", type: "VIDEO", filePath: "fixture", personId: "search-person", userId: owner.id, tags: { create: { tagId: "search-tag" } }, markers: { create: { id: "search-marker", label: "RÉSUMÉ", startSec: 1, endSec: 2 } } } });
  try {
    for (const q of ["café", "été", "élodie", "über", "résumé"]) assert.equal(await count(q), 1, q);
    assert.equal(await db.librarySearchDirty.count(), 0);
    await db.media.update({ where: { id: "search-updates" }, data: { title: "À BIENTÔT", memo: "CRÈME" } });
    await db.person.update({ where: { id: "search-person" }, data: { name: "ÅSA" } });
    await db.tag.update({ where: { id: "search-tag" }, data: { name: "FÜR" } });
    await db.mediaMarker.update({ where: { id: "search-marker" }, data: { label: "DÉBUT" } });
    for (const q of ["café", "été", "élodie", "über", "résumé"]) assert.equal(await count(q), 0, q);
    for (const q of ['"à bientôt"', "crème", "åsa", "für", "début"]) assert.equal(await count(q), 1, q);
    await db.mediaTag.deleteMany({ where: { mediaId: "search-updates" } });
    await db.mediaMarker.delete({ where: { id: "search-marker" } });
    assert.equal(await count("für"), 0); assert.equal(await count("début"), 0);
    await db.mediaTag.create({ data: { mediaId: "search-updates", tagId: "search-tag" } });
    assert.equal(await count("für"), 1);
    const results = await Promise.all([count("åsa"), count("crème"), count("für")]);
    assert.deepEqual(results, [1, 1, 1]);
  } finally {
    await db.media.delete({ where: { id: "search-updates" } });
    await db.person.delete({ where: { id: "search-person" } });
    await db.tag.delete({ where: { id: "search-tag" } });
  }
  assert.equal(await db.librarySearchField.count({ where: { mediaId: "search-updates" } }), 0);
  assert.equal(await db.librarySearchDirty.count({ where: { mediaId: "search-updates" } }), 0);
});

test("폴더 등록은 원본을 유지하고 같은 내용의 다른 파일을 중복 등록하지 않는다", async () => {
  const local = load("lib/local-import.ts");
  const video = path.join(folder, "local.mp4"), duplicate = path.join(folder, "same-content.mp4");
  fs.writeFileSync(video, "same-video-content"); fs.copyFileSync(video, duplicate);
  const preview = await local.scanLocalFolder(folder, owner); assert.ok(preview.items.some(i => i.path === video));
  const result = await local.importLocalFiles([video, duplicate], owner);
  assert.equal(result.imported.length, 1); assert.equal(result.duplicates.length, 1); assert.equal(result.errors.length, 0);
  assert.equal(fs.readFileSync(video, "utf8"), "same-video-content");
  await assert.rejects(local.importLocalFiles([video], { ...owner, role: "USER" }), /선택/);
});

test("크기가 같은 등록 영상이 없는 새 영상은 파일 전체를 읽지 않고 등록한다 (NAS에서 내용 지문 계산은 내려받기만큼 오래 걸림)", async t => {
  const local = load("lib/local-import.ts");
  const video = path.join(folder, "unique-size-new.mp4");
  fs.writeFileSync(video, "a-new-video-with-a-size-nobody-else-has-1234567");
  const reads = [];
  const original = fs.createReadStream;
  t.mock.method(fs, "createReadStream", (file, ...rest) => { reads.push(String(file)); return original.call(fs, file, ...rest); });
  const result = await local.importLocalFiles([video], owner);
  assert.equal(result.imported.length, 1);
  assert.deepEqual(reads.filter(file => file === video), [], "내용 지문을 계산하려고 파일 전체를 읽지 않는다");
});

test("앱이 받은 영상 파일 이름에서 날짜·제목·유튜브 주소를 읽고, 인물은 이름이 하나만 맞을 때만 고른다", () => {
  const info = load("lib/import-info.ts");
  assert.deepEqual(info.parseArchivedName(path.join("nas", "2026-02-14_260214 ITZY 류진 WANNABE 직캠 4K60p_2160p_LHQakoRYeYk_9e8814d6-e28.mkv")), {
    stem: "2026-02-14_260214 ITZY 류진 WANNABE 직캠 4K60p_2160p_LHQakoRYeYk_9e8814d6-e28",
    title: "260214 ITZY 류진 WANNABE 직캠 4K60p", recordedAt: "2026-02-14", videoId: "LHQakoRYeYk",
    sourceUrl: "https://www.youtube.com/watch?v=LHQakoRYeYk",
  });
  assert.equal(info.parseArchivedName("2025-12-02_title_1080p__EfRa_ywkEw_5851560b-992.mp4").videoId, "_EfRa_ywkEw", "id가 _로 시작해도 읽는다");
  assert.equal(info.parseArchivedName("내가 찍은 영상.mp4"), null);
  const persons = [{ id: "a", name: "아린" }, { id: "g", name: "프로미스나인" }, { id: "n", name: "이나경" }, { id: "x", name: "안" }];
  assert.equal(info.guessPerson("250420 오마이걸 아린 (Arin) - Sway", persons).id, "a");
  assert.equal(info.guessPerson("261218 프로미스나인 이나경 미스터 직캠", persons), null, "이름이 둘 걸리면 비워 둔다");
  assert.equal(info.guessPerson("안녕 직캠", persons), null, "한 글자 이름은 보지 않는다");
});

test("가져올 때 파일 이름에서 원본 링크·제목·날짜·인물을 넣고, 유튜브 제목·썸네일은 뒤에서 받으며 예전 영상도 고친 제목은 그대로 채운다", async t => {
  const stem = "2026-02-14_260214 Artist WANNABE 직캠_2160p_LHQakoRYeYk_9e8814d6-e28";
  const video = path.join(folder, stem + ".mkv");
  fs.writeFileSync(video, "archived-download-from-the-other-server-0001");
  const calls = [];
  const savedKey = process.env.YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(String(url));
    if (String(url).includes("/oembed")) return Response.json({ title: "260214 ITZY 류진 \"WANNABE\" 직캠 4K60p", thumbnail_url: "https://i.ytimg.com/vi/LHQakoRYeYk/hqdefault.jpg" });
    if (String(url).includes("i.ytimg.com")) return new Response(Buffer.from([0xff, 0xd8, 0xff]), { headers: { "content-type": "image/jpeg" } });
    return new Response("", { status: 404 });
  });
  t.after(() => { if (savedKey !== undefined) process.env.YOUTUBE_API_KEY = savedKey; });
  const local = load("lib/local-import.ts");
  const result = await local.importLocalFiles([video], owner);
  assert.equal(result.imported.length, 1);
  assert.deepEqual(result.filled, { info: 0, learned: 1, name: 0 }, "정보 파일이 없어 보관함의 인물 이름으로 채웠다");
  let media = await db.media.findFirst({ where: { filePath: video } });
  assert.equal(media.sourceUrl, "https://www.youtube.com/watch?v=LHQakoRYeYk");
  assert.equal(media.recordedAt.toISOString().slice(0, 10), "2026-02-14");
  assert.equal(media.personId, "person", "제목의 인물 이름 하나로 인물을 넣는다");
  await globalThis.__importInfoChain;
  media = await db.media.findUnique({ where: { id: media.id } });
  assert.equal(media.title, "260214 ITZY 류진 \"WANNABE\" 직캠 4K60p", "유튜브의 정확한 제목");
  assert.equal(media.thumbnailPath, `/media/${stem}.jpg`);
  assert.ok(fs.existsSync(path.join(folder, stem + ".jpg")), "썸네일은 이 서버 사진 폴더에 저장");
  assert.ok(calls.some(url => url.includes("maxresdefault")), "큰 썸네일부터 받는다");

  // 예전에 가져온 영상: 제목을 고치지 않은 것과 고친 것
  const oldStem = "2025-04-20_250420 오마이걸 Artist - Sway_3840p_J-8P3cy7qkY_388c0d36-687";
  const editedStem = "2025-04-21_어떤 영상_1080p_RMSQcFqznwc_5c1bdcfd-258";
  await db.media.create({ data: { id: "old-import", type: "VIDEO", title: oldStem, filePath: path.join(folder, oldStem + ".mkv"), sourceUrl: "", userId: owner.id } });
  await db.media.create({ data: { id: "edited-import", type: "VIDEO", title: "내가 고친 제목", filePath: path.join(folder, editedStem + ".mkv"), sourceUrl: "", userId: owner.id } });
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
  const info = load("lib/import-info.ts");
  assert.equal(await info.countFillableMedia(owner), 2);
  assert.deepEqual(await info.fillImportedInfo(owner), { filled: 2, info: 0, learned: 1, persons: 1, tags: 0 }, "인물 이름은 첫 영상 제목에만 있다");
  await globalThis.__importInfoChain;
  const old = await db.media.findUnique({ where: { id: "old-import" } });
  assert.equal(old.title, "250420 오마이걸 Artist - Sway", "유튜브에 못 물으면 파일 이름에서 뽑은 제목");
  assert.equal(old.sourceUrl, "https://www.youtube.com/watch?v=J-8P3cy7qkY");
  assert.equal(old.thumbnailPath, null, "썸네일을 못 받으면 비워 두어 카드가 영상 장면으로 표지를 만든다");
  assert.equal((await db.media.findUnique({ where: { id: "edited-import" } })).title, "내가 고친 제목", "고친 제목은 덮어쓰지 않는다");
  assert.equal(await info.countFillableMedia(owner), 0);
  await db.media.deleteMany({ where: { id: { in: [media.id, "old-import", "edited-import"] } } });
});

test("같이 쓰기 중이면 받은 서버가 NAS에 정보 파일을 남기고, 가져오는 서버는 그 인물·태그·메모·시크릿을 그대로 쓴다", async t => {
  const settingKey = { key: "SHARED_STORAGE" };
  await db.settings.upsert({ where: settingKey, create: { ...settingKey, value: "true" }, update: { value: "true" } });
  t.after(() => db.settings.deleteMany({ where: settingKey }));
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
  // 받은 서버: 정리해 둔 영상 2개(하나는 시크릿)의 정보 파일을 남긴다
  const openStem = "2026-03-01_Shared Open Stage_1080p_aaaaaaaaaaa_11111111-aaa";
  const secretStem = "2026-03-02_Shared Secret Stage_1080p_bbbbbbbbbbb_22222222-bbb";
  const open = path.join(folder, openStem + ".mp4"), secret = path.join(folder, secretStem + ".mp4");
  fs.writeFileSync(open, "shared-open-video-0001"); fs.writeFileSync(secret, "shared-secret-video-00002");
  await db.media.create({ data: { id: "sender-open", type: "VIDEO", title: "원래 제목", filePath: open, sourceUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa", user: { connect: { id: owner.id } },
    memo: "받은 서버 메모", recordedAt: new Date("2026-03-01"), person: { create: { name: "새 인물" } }, tags: { create: { tag: { create: { name: "공유태그" } } } } } });
  await db.media.create({ data: { id: "sender-secret", type: "VIDEO", title: "비밀 제목", filePath: secret, sourceUrl: "", userId: owner.id, isHidden: true, memo: "비밀 메모", personId: "person" } });
  const infoFile = load("lib/media-info-file.ts");
  const written = await infoFile.writeMissingInfoFiles(owner);
  assert.equal(written.failed, 0, "영상 파일이 없는 목록의 영상(1,000개)은 실패로 세지 않고 건너뛴다");
  assert.ok(written.written >= 2 && fs.existsSync(path.join(folder, openStem + ".info.json")));
  const secretInfo = JSON.parse(fs.readFileSync(path.join(folder, secretStem + ".info.json"), "utf8"));
  assert.deepEqual(secretInfo, { version: 1, hidden: true, person: "Artist" }, "시크릿 영상은 숨김 여부와 인물만 남긴다");
  assert.equal((await infoFile.writeMissingInfoFiles(owner)).written, 0, "이미 있으면 다시 쓰지 않는다");

  // 가져오는 서버: 목록에 없는 상태에서 가져온다 (다른 DB라고 보고 받은 서버의 행과 인물·태그를 지운다)
  await db.media.deleteMany({ where: { id: { in: ["sender-open", "sender-secret"] } } });
  await db.person.deleteMany({ where: { name: "새 인물" } });
  await db.tag.deleteMany({ where: { name: "공유태그" } });
  const result = await load("lib/local-import.ts").importLocalFiles([open, secret], owner);
  assert.equal(result.imported.length, 2);
  assert.deepEqual(result.filled, { info: 2, learned: 0, name: 0 });
  const got = await db.media.findFirst({ where: { filePath: open }, include: { person: true, tags: { include: { tag: true } } } });
  assert.equal(got.title, "원래 제목");
  assert.equal(got.memo, "받은 서버 메모");
  assert.equal(got.person.name, "새 인물", "등록되지 않은 인물은 만든다");
  assert.deepEqual(got.tags.map(item => item.tag.name), ["공유태그"]);
  const hidden = await db.media.findFirst({ where: { filePath: secret } });
  assert.equal(hidden.isHidden, true, "시크릿 영상은 숨김으로 가져온다");
  assert.equal(hidden.personId, "person");
  assert.equal(hidden.title, "Shared Secret Stage", "시크릿 정보 파일에는 제목이 없어 파일 이름에서");
  await globalThis.__importInfoChain;
  await db.media.deleteMany({ where: { filePath: { in: [open, secret] } } });
});

test("촬영일은 1900년부터 오늘까지만 받는다: 수정·추가 API와 NAS 정보 파일", async () => {
  const { recordedDateError } = load("lib/local-date.ts");
  for (const ok of ["", null, "1900-01-01", new Date().toISOString().slice(0, 10)]) assert.equal(recordedDateError(ok), "", String(ok));
  for (const bad of ["1111-01-01", "0002-01-01", "2999-01-01", "날짜 아님"]) assert.notEqual(recordedDateError(bad), "", bad);

  const { NextResponse } = require("next/server");
  const api = modules({ "@/lib/prisma": { prisma: db }, "@/lib/api-auth": { getSessionUser: async () => owner, unauthorized: () => NextResponse.json({}, { status: 401 }) } });
  const send = (method, body) => new Request("http://local/api/media", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await db.media.create({ data: { id: "dated", title: "날짜 시험", type: "VIDEO", filePath: "", sourceUrl: "https://www.youtube.com/watch?v=ddddddddddd", userId: owner.id } });
  const patch = body => api("app/api/media/[id]/route.ts").PATCH(send("PATCH", body), { params: Promise.resolve({ id: "dated" }) });
  assert.equal((await patch({ recordedAt: "2026-05-01" })).status, 200);
  assert.equal((await patch({ recordedAt: "1111-01-01" })).status, 400);
  assert.equal((await db.media.findUnique({ where: { id: "dated" } })).recordedAt.toISOString().slice(0, 10), "2026-05-01", "잘못된 날짜는 저장하지 않는다");
  assert.equal((await patch({ recordedAt: null })).status, 200, "비울 수 있다");
  assert.equal((await api("app/api/media/route.ts").POST(send("POST", { url: "https://www.youtube.com/watch?v=ccccccccccc", saveMode: "link", recordedAt: "1111-01-01" }))).status, 400);
  assert.equal(await db.media.count({ where: { sourceUrl: { contains: "ccccccccccc" } } }), 0);

  const video = path.join(folder, "wrong-year.mp4");
  fs.writeFileSync(path.join(folder, "wrong-year.info.json"), JSON.stringify({ version: 1, hidden: false, title: "옛 정보", recordedAt: "1111-01-01" }));
  const read = await load("lib/media-info-file.ts").readInfoFile(video);
  assert.equal(read.title, "옛 정보");
  assert.equal(read.recordedAt, undefined, "다른 서버가 남긴 잘못된 연도는 가져오지 않는다");
  const { parseArchivedName } = load("lib/import-info.ts");
  assert.equal(parseArchivedName("1111-01-01_Old Stage_1080p_eeeeeeeeeee.mp4").recordedAt, null, "파일 이름의 잘못된 연도도 쓰지 않는다");
  assert.equal(parseArchivedName("2025-09-20_Old Stage_1080p_eeeeeeeeeee.mp4").recordedAt, "2025-09-20");
  await db.media.delete({ where: { id: "dated" } });
});

test("보관함에서 배운 규칙: 같은 낱말이 늘 가리키던 인물·태그를 비어 있는 칸에 쓰고, 흔한 낱말·한 번뿐인 낱말은 쓰지 않는다", async () => {
  const library = [
    { title: "ITZY 예지 직캠", personId: "itzy", tags: ["직캠", "공연·축제"] },
    { title: "ITZY - WANNABE MusicCore", personId: "itzy", tags: ["음악방송"] },
    { title: "ITZY 유나 fancam", personId: "itzy", tags: ["직캠"] },
    { title: "MusicCore 아일릿 you", personId: "illit", tags: ["음악방송"] },
    { title: "아일릿 Magnetic you", personId: "illit", tags: [] },
    { title: "Hearts2Hearts once", personId: "h2h", tags: [] },
  ];
  const { learnFromLibrary } = modules({ "@/lib/prisma": { prisma: {
    media: { findMany: async () => library.map(row => ({ title: row.title, personId: row.personId, tags: row.tags.map(name => ({ tag: { name } })) })) },
    person: { findMany: async () => [{ id: "itzy", name: "잇지" }, { id: "illit", name: "아일릿" }, { id: "h2h", name: "하츠투하츠" }, { id: "asa", name: "아사" }, { id: "bm", name: "베이비몬스터" }] },
    tag: { findMany: async () => ["직캠", "공연·축제", "음악방송"].map(name => ({ name })) },
  } } })("lib/import-info.ts");
  const rules = await learnFromLibrary();
  assert.equal(rules.person("260214 ITZY 류진 WANNABE 직캠").id, "itzy", "영상 3개가 모두 잇지인 ITZY");
  assert.equal(rules.person("Hearts2Hearts FOCUS"), null, "한 번만 나온 낱말은 규칙이 아니다");
  assert.equal(rules.person("You and me"), null, "흔한 영어 낱말(you)은 보지 않는다");
  assert.equal(rules.person("베이비몬스터 아사 직캠"), null, "이름이 둘 걸리고 배운 것도 없으면 비운다");
  assert.deepEqual(rules.tags("KISS OF LIFE Igloo MusicCore").sort(), ["음악방송"], "MusicCore가 든 영상 2개가 모두 음악방송");
  assert.ok(rules.tags("260814 아사 직 캠").includes("직캠"), "태그 이름은 띄어쓰기를 무시하고 찾는다");
  assert.deepEqual(rules.tags("음악방송무대"), ["음악방송"]);
});

test("경로 복구는 옮긴 원본과 표지를 연결하고 재생 순서, 이어보기, 인물·태그를 유지한다", async () => {
  const local = load("lib/local-import.ts");
  const old = path.join(folder, "move-old"), current = path.join(folder, "move-new");
  fs.mkdirSync(old);
  const previous = path.join(old, "옮긴 영상.mp4"), thumbnail = path.join(old, "옮긴 영상.jpg");
  fs.writeFileSync(previous, "four"); fs.writeFileSync(thumbnail, "cover");
  await db.media.create({ data: {
    id: "moved", title: "moved", type: "VIDEO", filePath: previous, thumbnailPath: thumbnail, fileSize: 4,
    userId: owner.id, personId: "person", tags: { create: { tagId: "tag" } },
    watchProgress: { create: { userId: owner.id, position: 30, duration: 60, completed: false } },
  } });
  await db.playlist.create({ data: { id: "recovery-list", name: "recovery", userId: owner.id, items: { create: { mediaId: "moved", position: 7 } } } });
  await db.media.create({ data: { id: "hidden-moved", title: "hidden", type: "VIDEO", filePath: path.join(old, "숨긴 영상.mp4"), fileSize: 6, isHidden: true } });
  fs.writeFileSync(path.join(old, "숨긴 영상.mp4"), "secret");
  fs.writeFileSync(path.join(old, "옮긴 영상.ko.vtt"), "WEBVTT");
  fs.renameSync(old, current);
  const file = path.join(current, "옮긴 영상.mp4");
  const preview = await local.scanLocalFolder(current, owner);
  assert.deepEqual(preview.missing.find(media => media.id === "moved").candidates, [{ path: file, bytes: 4 }]);
  assert.equal(preview.items.find(item => item.path === file).status, "reconnect");
  assert.ok(!preview.items.some(item => item.name === "숨긴 영상.mp4"));
  assert.ok((await local.scanLocalFolder(current, { ...owner, secretMode: true })).items.some(item => item.name === "숨긴 영상.mp4"));
  const hiddenImport = await local.importLocalFiles([path.join(current, "숨긴 영상.mp4")], owner);
  assert.deepEqual(hiddenImport.duplicates, [path.join(current, "숨긴 영상.mp4")]);
  assert.deepEqual(hiddenImport.imported, []);
  const api = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => owner, forbidden: () => Response.json({}, { status: 403 }) },
  })("app/api/library/import/route.ts");
  const response = await api.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({
    confirm: true, action: "reconnect-many", selections: [
      { id: "moved", path: file, previousPath: previous }, { id: "moved", path: file, previousPath: previous },
      { id: "hidden-moved", path: path.join(current, "숨긴 영상.mp4"), previousPath: path.join(old, "숨긴 영상.mp4") },
    ],
  }) }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.connected, ["moved"]);
  assert.equal(result.errors.length, 2);
  const media = await db.media.findUnique({ where: { id: "moved" }, include: { tags: true, playlistItems: true } });
  assert.equal(media.filePath, file);
  assert.equal(media.thumbnailPath, path.join(current, "옮긴 영상.jpg"));
  assert.equal(media.personId, "person");
  assert.deepEqual(media.tags.map(tag => tag.tagId), ["tag"]);
  assert.deepEqual(media.playlistItems.map(item => [item.playlistId, item.position]), [["recovery-list", 7]]);
  assert.equal((await db.watchProgress.findUnique({ where: { userId_mediaId: { userId: owner.id, mediaId: "moved" } } })).position, 30);
  assert.equal(load("lib/media-files.ts").findSubtitleFiles(media.filePath)[0].lang, "ko");
  await assert.rejects(local.reconnectLocalFile("moved", file, owner), /기존 파일/);
});

test("NAS 공유에 연결된 상태에서 폴더가 없으면 누락으로 표시하고, 공유에 연결할 수 없으면 확인 보류로 분리한다", async () => {
  const online = String.raw`\\NAS\media\archived\video.mp4`;
  const offline = String.raw`\\off-nas\media\archived\video.mp4`;
  const rootPath = String.raw`\\NAS\media` + "\\";
  const calls = [];
  const stat = async file => {
    calls.push(file);
    if (file === rootPath) return { isDirectory: () => true };
    throw Object.assign(new Error("unavailable"), { code: "ENOENT" });
  };
  // 공유 루트 확인은 lib/media-storage.ts(isFolderReachable, "fs")가 맡는다
  const { mediaFileInspector, networkShareRoot } = modules({ "node:fs/promises": { stat }, fs: { ...fs, promises: { ...fs.promises, stat } } })("lib/media-file-state.ts");
  assert.equal(networkShareRoot(online), rootPath);
  assert.equal(networkShareRoot("//NAS/media/archived/video.mp4"), rootPath);
  const inspector = mediaFileInspector();
  assert.deepEqual(await inspector.inspect(online), { kind: "missing" });
  assert.deepEqual(await inspector.inspect(offline), { kind: "unavailable" });
  assert.deepEqual(await inspector.inspect(""), { kind: "link" });
  assert.equal(calls.includes(offline), false);
});

test("후보 파일의 상태를 읽지 못하면 폴더 검사가 불완전하다고 표시한다", async () => {
  const scanRoot = path.join(folder, "scan-fixture");
  const old = path.join(folder, "old", "clip.mp4");
  const locked = path.join(scanRoot, "two", "clip.mp4");
  const entry = (name, directory) => ({ name, isDirectory: () => directory, isFile: () => !directory });
  const mockFs = {
    realpath: async file => file,
    stat: async file => {
      if (file === old || file === locked) throw Object.assign(new Error("fixture"), { code: file === old ? "ENOENT" : "EACCES" });
      return { isFile: () => true, size: 4 };
    },
    readdir: async dir => dir === scanRoot ? [entry("one", true), entry("two", true)] : [entry("clip.mp4", false)],
  };
  const { scanLocalFolder } = modules({
    "node:fs": { ...fs, promises: mockFs }, "node:fs/promises": mockFs,
    "@/lib/prisma": { prisma: { media: { findMany: async () => [{ id: "scan", filePath: old, title: "clip", fileSize: 4, thumbnailPath: null, deletedAt: null, isHidden: false }] } } },
    "@/lib/allowed-paths": { existingMediaPathResolver: async () => async file => file },
  })("lib/local-import.ts");
  const scan = await scanLocalFolder(scanRoot, owner);
  assert.equal(scan.missing[0].candidates.length, 1);
  assert.equal(scan.unreadableFiles, 1);
  assert.equal(scan.unreadableFolders, 0);
});

test("파일이 수백 개라 목록 읽기가 3초를 넘기는 NAS 폴더도 새 파일 가져오기에서 읽는다", async () => {
  const scanRoot = path.join(folder, "slow-nas");
  const mockFs = {
    realpath: async file => file,
    stat: async () => ({ isFile: () => true, size: 7 }),
    // 12-21 실제 NAS(파일 428개)에서 4~5초 걸렸다
    readdir: async () => { await new Promise(resolve => setTimeout(resolve, 3300)); return [{ name: "new.mp4", isDirectory: () => false, isFile: () => true }]; },
  };
  const { scanLocalFolder } = modules({
    "node:fs": { ...fs, promises: mockFs }, "node:fs/promises": mockFs,
    "@/lib/prisma": { prisma: { media: { findMany: async () => [] } } },
    "@/lib/allowed-paths": { existingMediaPathResolver: async () => async file => file },
  })("lib/local-import.ts");
  const scan = await scanLocalFolder(scanRoot, owner);
  assert.deepEqual(scan.items.map(item => [item.name, item.status]), [["new.mp4", "new"]]);
});

test("착장 초안은 계정·영상·사진마다 구분해 복구하고 다른 사진의 초안을 보존한다", () => {
  const drafts = load("lib/outfit-drafts.ts"), values = new Map();
  const store = { getItem: k => values.get(k) || null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
  drafts.writeOutfitDrafts(store, "owner", "media", { first: { description: "첫 초안" }, second: { description: "두 번째" } });
  assert.equal(drafts.readOutfitDrafts(store, "owner", "media").first.description, "첫 초안");
  assert.deepEqual(drafts.readOutfitDrafts(store, "other", "media"), {});
  assert.deepEqual(drafts.readOutfitDrafts(store, "owner", "other-media"), {});
});

test("기존 자막은 링크 전환·다시 받기·화질 변경 뒤에도 같은 영상 ID와 번호로 재생된다", async () => {
  const id = "subtitle-conversion";
  const first = path.join(folder, "subtitle-720p.mp4");
  const second = path.join(folder, "subtitle-1080p.mp4");
  const third = path.join(folder, "subtitle-480p.mp4");
  const legacy = path.join(folder, "subtitle-720p.und-import1.vtt");
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n기존 자막\n";
  for (const file of [first, second, third]) fs.writeFileSync(file, "video");
  fs.writeFileSync(legacy, vtt);
  const media = await db.media.create({ data: { id, type: "VIDEO", title: "subtitle", filePath: first, sourceUrl: "https://example.com/source.mp4", userId: owner.id } });
  try {
    const integration = modules({
      "@/lib/prisma": { prisma: db },
      "@/lib/media-probe": { probeMediaInfo: async () => ({ fileSize: 5 }) },
      "@/lib/api-auth": { getSessionUser: async () => owner },
      "@/lib/source-availability": { checkSourceAvailable: async () => ({ ok: true }) },
    });
    const stored = integration("lib/imported-subtitles.ts");
    const [linked] = await integration("lib/convert-to-link.ts").convertMediaToLinks([media]);
    assert.equal(linked.ok, true);
    assert.equal(fs.existsSync(first), false);
    assert.equal(fs.readFileSync(legacy, "utf8"), vtt);
    assert.equal(await stored.readImportedSubtitle(id, 1), vtt);
    const replace = integration("lib/media-db.ts").replaceMediaFile;
    const local = await replace(linked.media, { filePath: second, thumbnailPath: null, title: "subtitle" });
    assert.equal(await stored.storeImportedSubtitle(local, vtt + "추가"), 2);
    const secondLegacy = path.join(folder, "subtitle-1080p.und-import3.vtt");
    fs.writeFileSync(secondLegacy, vtt + "세 번째");
    await replace(local, { filePath: third, thumbnailPath: null, title: "subtitle" });
    const stream = integration("app/api/stream/route.ts");
    assert.deepEqual(await stored.listImportedSubtitleNumbers(id), [1, 2, 3]);
    for (const [number, contents] of [[1, vtt], [2, vtt + "추가"], [3, vtt + "세 번째"]]) {
      const response = await stream.GET(new Request(`http://local/api/stream?id=${id}&type=sub&lang=und-import${number}`));
      assert.equal(response.status, 200);
      assert.equal(await response.text(), contents);
    }
  } finally {
    await db.media.delete({ where: { id } });
  }
});

test("다른 PC의 서버와 저장 폴더를 같이 쓰면 링크로 바꾸기·다시 받기가 예전 파일을 지우지 않는다", async () => {
  const id = "shared-storage-convert";
  const first = path.join(folder, "shared-720p.mp4");
  const copy = path.join(folder, "shared-720p.720p.mp4");
  const second = path.join(folder, "shared-1080p.mp4");
  const third = path.join(folder, "shared-480p.mp4");
  for (const file of [first, copy, second, third]) fs.writeFileSync(file, "video");
  await db.settings.upsert({ where: { key: "SHARED_STORAGE" }, create: { key: "SHARED_STORAGE", value: "true" }, update: { value: "true" } });
  const media = await db.media.create({ data: { id, type: "VIDEO", title: "shared", filePath: first, sourceUrl: "https://example.com/shared.mp4", userId: owner.id } });
  try {
    const integration = modules({
      "@/lib/prisma": { prisma: db },
      "@/lib/media-probe": { probeMediaInfo: async () => ({ fileSize: 5 }) },
      "@/lib/api-auth": { getSessionUser: async () => owner },
      "@/lib/source-availability": { checkSourceAvailable: async () => ({ ok: true }) },
    });
    const [linked] = await integration("lib/convert-to-link.ts").convertMediaToLinks([media]);
    assert.equal(linked.ok, true);
    assert.equal(linked.freedBytes, 0);
    assert.equal(linked.remainingFiles, 2, "원본과 720p 사본은 남은 파일로 알린다");
    assert.ok(fs.existsSync(first) && fs.existsSync(copy), "다른 서버가 쓰는 파일은 지우지 않는다");
    const replace = integration("lib/media-db.ts").replaceMediaFile;
    const local = await replace(linked.media, { filePath: second, thumbnailPath: null, title: "shared" });
    await replace(local, { filePath: third, thumbnailPath: null, title: "shared" });
    assert.ok(fs.existsSync(second), "다시 받은 뒤에도 예전 파일을 남긴다");
  } finally {
    await db.media.delete({ where: { id } });
    await db.settings.deleteMany({ where: { key: "SHARED_STORAGE" } });
  }
});

test("다시 받기는 최신 제목을 유지하고 휴지통 항목과 공유하는 파일을 보존한다", async () => {
  const oldVideo = path.join(folder, "redownload-shared.mp4");
  const oldSubtitle = path.join(folder, "redownload-shared.ko.vtt");
  const oldThumbnail = path.join(folder, "redownload-shared.jpg");
  const replacement = path.join(folder, "redownload-next.mp4");
  for (const file of [oldVideo, oldSubtitle, oldThumbnail, replacement]) fs.writeFileSync(file, "content");
  const id = "redownload-shared";
  const otherId = "redownload-shared-trash";
  const media = await db.media.create({ data: { id, type: "VIDEO", title: "기존 제목", filePath: oldVideo, thumbnailPath: oldThumbnail, sourceUrl: "https://example.com/video" } });
  await db.media.create({ data: { id: otherId, type: "VIDEO", title: "휴지통", filePath: "/media/redownload-shared.mp4", thumbnailPath: "/media/redownload-shared.jpg", deletedAt: new Date() } });
  try {
    await db.media.update({ where: { id }, data: { title: "받는 도중 수정한 제목" } });
    const updated = await load("lib/media-db.ts").replaceMediaFile(media, { filePath: replacement, thumbnailPath: null, title: "다운로드 제목" });
    assert.equal(updated.filePath, replacement);
    assert.equal(updated.title, "받는 도중 수정한 제목");
    for (const file of [oldVideo, oldSubtitle, oldThumbnail]) assert.equal(fs.readFileSync(file, "utf8"), "content");
  } finally {
    await db.media.deleteMany({ where: { id: { in: [id, otherId] } } });
  }
});

test("다운로드 중 원본 주소가 바뀌면 새 파일만 정리하고 현재 연결을 유지한다", async () => {
  const id = "redownload-source-edit";
  const original = path.join(folder, "redownload-original.mp4");
  const result = path.join(folder, "redownload-stale.mp4");
  fs.writeFileSync(original, "original");
  fs.writeFileSync(result, "outdated");
  const media = await db.media.create({ data: { id, title: "영상", type: "VIDEO", filePath: original, sourceUrl: "https://example.com/old" } });
  try {
    const sourceUrl = "https://example.com/new";
    await db.media.update({ where: { id }, data: { sourceUrl } });
    await assert.rejects(load("lib/media-db.ts").replaceMediaFile(media, { filePath: result, thumbnailPath: null }), /영상 정보가 변경/);
    const current = await db.media.findUnique({ where: { id } });
    assert.equal(current.sourceUrl, sourceUrl);
    assert.equal(current.filePath, original);
    assert.equal(fs.readFileSync(original, "utf8"), "original");
    assert.equal(fs.existsSync(result), false);
  } finally {
    await db.media.delete({ where: { id } });
  }
});
