const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const { PrismaClient } = require("@prisma/client");
const root = path.resolve(__dirname, "..");

function modules(stubs) {
  const cache = new Map();
  const load = filename => {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = new Module(filename, module);
    cache.set(filename, mod);
    mod.paths = module.paths;
    mod.require = request => {
      if (Object.hasOwn(stubs, request)) return stubs[request];
      if (request.startsWith("@/")) return load(path.resolve(root, request.slice(2) + ".ts"));
      if (request.startsWith(".")) return load(path.resolve(path.dirname(filename), request + ".ts"));
      return require(request);
    };
    mod._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
    return mod.exports;
  };
  return filename => load(path.resolve(root, filename));
}

const owner = { id: "owner", username: "owner", role: "USER" };
const admin = { id: "admin", username: "admin", role: "ADMIN" };
const other = { id: "other", username: "other", role: "USER" };
let user = null;
let db, tempDir, mediaDir, folder, load;
const params = id => ({ params: Promise.resolve({ id }) });
const req = (body, method = "PATCH") => new Request("http://local/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test.before(async () => {
  process.env.MEDIA_ARCHIVE_MEDIA_DIR = path.join(root, "public", "media");
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "media-privacy-"));
  folder = `.secret-mode-test-${path.basename(tempDir)}`;
  mediaDir = path.join(root, "public", "media", folder);
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(path.join(mediaDir, "owner.mp4"), "0123456789");
  fs.writeFileSync(path.join(mediaDir, "owner.webp"), "thumbnail");
  fs.writeFileSync(path.join(mediaDir, "owner.ko.vtt"), "WEBVTT\n");
  db = new PrismaClient({ datasources: { db: { url: `file:${path.join(tempDir, "test.db").replace(/\\/g, "/")}` } } });
  const sql = execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", path.join(root, "prisma/schema.prisma"), "--script"], { encoding: "utf8", cwd: root });
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
  for (const value of [owner, admin, other]) await db.user.create({ data: { ...value, password: "test" } });
  await db.person.create({ data: { id: "private-person", name: "private-person" } });
  await db.tag.create({ data: { id: "private-tag", name: "private-tag" } });
  for (const [id, userId, isHidden] of [["public", owner.id, false], ["owner-hidden", owner.id, true], ["other-hidden", other.id, true], ["orphan-hidden", null, true]]) {
    await db.media.create({ data: { id, title: id, userId, isHidden, type: "VIDEO", filePath: `/media/${folder}/${id === "owner-hidden" ? "owner" : id}.mp4`, thumbnailPath: id === "owner-hidden" ? `/media/${folder}/owner.webp` : null, sourceUrl: `https://example.com/${id}`, ...(id === "owner-hidden" ? { personId: "private-person", tags: { create: { tagId: "private-tag" } } } : {}) } });
  }
  await db.playlist.create({ data: { id: "list", name: "list", userId: owner.id, items: { create: ["public", "owner-hidden", "other-hidden"].map((mediaId, position) => ({ mediaId, position })) } } });
  await db.favorite.create({ data: { userId: owner.id, mediaId: "owner-hidden" } });
  await db.downloadJob.create({ data: { id: "job", userId: owner.id, mediaId: "owner-hidden", url: "https://example.com/owner-hidden", title: "owner-hidden", quality: "best", options: "{}", status: "DONE" } });
  load = modules({
    "@/lib/prisma": { prisma: db },
    "@/lib/api-auth": { getSessionUser: async () => user, unauthorized: () => Response.json({}, { status: 401 }), notFound: () => Response.json({}, { status: 404 }), forbidden: () => Response.json({}, { status: 403 }), canEditMedia: (u, m) => !!u && (u.role === "ADMIN" || m.userId === u.id) },
    "@/lib/download-queue": { kickQueue: () => {}, isQueuePaused: () => false, queueStorageProblem: () => null },
  });
});

test.after(async () => {
  await db?.$disconnect();
  if (tempDir && tempDir.startsWith(path.join(os.tmpdir(), "media-privacy-"))) fs.rmSync(tempDir, { recursive: true, force: true });
  if (mediaDir && mediaDir.startsWith(path.join(root, "public", "media", ".secret-mode-test-"))) fs.rmSync(mediaDir, { recursive: true, force: true });
});

test("일반 모드에서는 등록자·관리자도 숨긴 목록을 받지 않고, 시크릿 모드는 등록자·관리자만 반환", async () => {
  const api = load("app/api/media/route.ts");
  for (const value of [null, owner, admin, other]) {
    user = value;
    assert.deepEqual((await (await api.GET()).json()).map(m => m.id), ["public"]);
  }
  for (const [value, ids] of [[owner, ["owner-hidden", "public"]], [other, ["other-hidden", "public"]], [admin, ["orphan-hidden", "other-hidden", "owner-hidden", "public"]]]) {
    user = { ...value, secretMode: true };
    assert.deepEqual((await (await api.GET()).json()).map(m => m.id).sort(), ids.sort());
  }
});

test("숨기기 권한·입력 검사, 일반 모드 접근 차단, 시크릿 모드 해제와 DB 지속성", async () => {
  const api = load("app/api/media/[id]/visibility/route.ts");
  user = null;
  assert.equal((await api.PATCH(req({ isHidden: true }), params("public"))).status, 401);
  user = other;
  assert.equal((await api.PATCH(req({ isHidden: true }), params("public"))).status, 403);
  user = owner;
  assert.equal((await api.PATCH(req({ isHidden: "true" }), params("public"))).status, 400);
  assert.equal((await api.PATCH(req({ isHidden: true }), params("public"))).status, 200);
  assert.equal((await db.media.findUnique({ where: { id: "public" } })).isHidden, true);
  assert.equal((await api.PATCH(req({ isHidden: false }), params("public"))).status, 404);
  user = { ...other, secretMode: true };
  assert.equal((await api.PATCH(req({ isHidden: false }), params("public"))).status, 404);
  user = { ...owner, secretMode: true };
  assert.equal((await api.PATCH(req({ isHidden: false }), params("public"))).status, 200);
  assert.equal((await db.media.findUnique({ where: { id: "public" } })).isHidden, false);
});

test("다중 선택 숨기기·해제: 권한·일반/시크릿 모드·중복 선택·같은 상태·휴지통을 올바르게 처리한다", async () => {
  const api = load('app/api/media/bulk/route.ts');
  const rows = [
    { id: 'bulk-one', userId: owner.id }, { id: 'bulk-two', userId: owner.id },
    { id: 'bulk-other', userId: other.id }, { id: 'bulk-trash', userId: owner.id, deletedAt: new Date() },
  ];
  await db.media.createMany({ data: rows.map(row => ({ ...row, title: row.id, memo: '원문 유지', type: 'VIDEO', filePath: `/media/${folder}/owner.mp4` })) });
  const post = (ids, action) => api.POST(req({ ids, action }, 'POST'));
  try {
    user = null;
    assert.equal((await post(['bulk-one'], 'hide')).status, 401);
    user = owner;
    let response = await post(['bulk-one', 'bulk-two', 'bulk-other', 'bulk-trash', 'missing', 'other-hidden'], 'hide');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { applied: 2, skipped: 4 });
    assert.equal((await db.media.findUnique({ where: { id: 'bulk-one' } })).isHidden, true);
    assert.equal((await db.media.findUnique({ where: { id: 'bulk-other' } })).isHidden, false);
    assert.equal((await db.media.findUnique({ where: { id: 'bulk-trash' } })).isHidden, false);
    response = await post(['bulk-one', 'bulk-two'], 'unhide');
    assert.deepEqual(await response.json(), { applied: 0, skipped: 2 });
    user = { ...owner, secretMode: true };
    response = await post(['bulk-one', 'bulk-one', 'bulk-two', 'other-hidden'], 'unhide');
    assert.deepEqual(await response.json(), { applied: 2, skipped: 1 });
    response = await post(['bulk-one', 'bulk-two'], 'hide');
    assert.deepEqual(await response.json(), { applied: 2, skipped: 0 });
    response = await post(['bulk-one', 'bulk-two'], 'hide');
    assert.deepEqual(await response.json(), { applied: 0, skipped: 2 });
    user = admin;
    assert.deepEqual(await (await post(['bulk-other'], 'hide')).json(), { applied: 1, skipped: 0 });
    assert.deepEqual(await (await post(['bulk-other'], 'unhide')).json(), { applied: 0, skipped: 1 });
    user = { ...admin, secretMode: true };
    assert.deepEqual(await (await post(['bulk-other'], 'unhide')).json(), { applied: 1, skipped: 0 });
    const one = await db.media.findUnique({ where: { id: 'bulk-one' } });
    assert.equal(one.memo, '원문 유지'); assert.equal(one.deletedAt, null);
    assert.ok(fs.existsSync(path.join(mediaDir, 'owner.mp4')));
    assert.equal((await post([], 'hide')).status, 400);
  } finally { await db.media.deleteMany({ where: { id: { startsWith: 'bulk-' } } }); }
});

test("영상·썸네일·자막·다운로드는 일반 모드와 다른 사용자를 차단하고 허용된 Range 응답은 캐시하지 않는다", async () => {
  const api = load("app/api/stream/route.ts");
  for (const value of [null, owner, admin, { ...other, secretMode: true }]) {
    user = value;
    for (const type of ["video", "thumb", "sub"]) assert.equal((await api.GET(new Request(`http://local/api/stream?id=owner-hidden&type=${type}&lang=ko&download=1`))).status, 404);
  }
  user = { ...owner, secretMode: true };
  const range = await api.GET(new Request("http://local/api/stream?id=owner-hidden", { headers: { Range: "bytes=2-5" } }));
  assert.equal(range.status, 206);
  assert.match(range.headers.get("Cache-Control"), /no-store/);
  assert.equal(await range.text(), "2345");
  const sub = await api.GET(new Request("http://local/api/stream?id=owner-hidden&type=sub&lang=ko"));
  assert.equal(await sub.text(), "WEBVTT\n");
  const thumb = await api.GET(new Request("http://local/api/stream?id=owner-hidden&type=thumb"));
  assert.equal(await thumb.text(), "thumbnail");
});

test("이전 정적 파일 주소도 같은 접근 규칙을 적용하고 경로 탈출을 거절한다", async () => {
  const api = load("app/api/media-file/[...path]/route.ts");
  const route = file => api.GET(new Request("http://local/media/file"), { params: Promise.resolve({ path: [folder, file] }) });
  for (const value of [null, owner, { ...other, secretMode: true }]) {
    user = value;
    assert.equal((await route("owner.mp4")).status, 404);
    assert.equal((await route("owner.webp")).status, 404);
    assert.equal((await route("owner.ko.vtt")).status, 404);
  }
  user = { ...owner, secretMode: true };
  assert.equal(await (await route("owner.mp4")).text(), "0123456789");
  assert.equal(await (await route("owner.webp")).text(), "thumbnail");
  assert.equal(await (await route("owner.ko.vtt")).text(), "WEBVTT\n");
  assert.equal((await route("../dev.db")).status, 404);
});

test("재생목록 개수·내보내기·다운로드 기록·분류에서 숨긴 영상 정보를 제외", async () => {
  user = owner;
  const playlists = await (await load("app/api/playlists/route.ts").GET(new Request("http://local/api/playlists?mediaId=owner-hidden&covers=1"))).json();
  assert.equal(playlists.playlists[0].count, 1);
  assert.equal(playlists.playlists[0].contains, false);
  assert.deepEqual(playlists.playlists[0].covers, []);
  const exported = await (await load("app/api/library/export/route.ts").GET()).json();
  assert.deepEqual(exported.media.map(m => m.id), ["public"]);
  assert.deepEqual(exported.playlists[0].mediaIds, ["public"]);
  assert.deepEqual(exported.favorites, []);
  assert.deepEqual(exported.persons, []);
  assert.deepEqual(exported.tags, []);
  assert.deepEqual((await (await load("app/api/downloads/route.ts").GET()).json()).jobs, []);
  assert.equal((await load("app/api/downloads/[id]/route.ts").POST(req({}, "POST"), params("job"))).status, 404);
  const taxonomy = () => load("app/api/taxonomy/route.ts").GET(new Request("http://local/api/taxonomy?images=1"));
  assert.deepEqual(await (await taxonomy()).json(), { persons: [], tags: [] });
  user = { ...owner, secretMode: true };
  const preview = (await (await load("app/api/playlists/route.ts").GET(new Request("http://local/api/playlists?mediaId=owner-hidden&covers=1"))).json()).playlists[0];
  assert.equal(preview.count, 2);
  assert.equal(preview.contains, true);
  assert.match(preview.covers[0], /id=owner-hidden&type=thumb/);
  assert.match((await (await taxonomy()).json()).persons[0].thumbnail, /id=owner-hidden&type=thumb/);
  assert.equal((await (await load("app/api/library/export/route.ts").GET()).json()).media.length, 2);
  assert.equal((await (await load("app/api/downloads/route.ts").GET()).json()).jobs.length, 1);
});

test("휴지통 썸네일은 복원 권한과 시크릿 모드를 확인하고 일반 스트림을 열지 않는다", async () => {
  const thumbUrl = "http://local/api/stream?id=owner-hidden&type=trash-thumb";
  const stream = load("app/api/stream/route.ts");
  const trash = load("app/api/library/trash/route.ts");
  await db.media.update({ where: { id: "owner-hidden" }, data: { deletedAt: new Date() } });
  try {
    for (const viewer of [null, owner, admin, { ...other, secretMode: true }]) {
      user = viewer;
      assert.equal((await stream.GET(new Request(thumbUrl))).status, 404);
      if (viewer) assert.deepEqual((await (await trash.GET()).json()).items, []);
    }
    for (const viewer of [owner, admin]) {
      user = { ...viewer, secretMode: true };
      const { items: [item] } = await (await trash.GET()).json();
      assert.equal(item.thumbnail, new URL(thumbUrl).pathname + new URL(thumbUrl).search);
      assert.equal(typeof item.personName, "string");
      const result = await stream.GET(new Request(thumbUrl));
      assert.equal(await result.text(), "thumbnail");
      assert.match(result.headers.get("Cache-Control"), /no-store/);
      assert.equal((await stream.GET(new Request(thumbUrl.replace("trash-thumb", "video")))).status, 404);
    }
  } finally {
    await db.media.update({ where: { id: "owner-hidden" }, data: { deletedAt: null } });
  }
  assert.equal((await stream.GET(new Request(thumbUrl))).status, 404);
});

test("숨긴 영상의 댓글·즐겨찾기·시청 기록·조회수·재생목록 추가도 직접 주소 접근을 거절", async () => {
  user = owner;
  const mediaParams = { params: Promise.resolve({ mediaId: "owner-hidden" }) };
  assert.equal((await load("app/api/comments/[mediaId]/route.ts").GET(new Request("http://local/comments"), mediaParams)).status, 404);
  assert.equal((await load("app/api/favorites/[mediaId]/route.ts").POST(req({}, "POST"), mediaParams)).status, 404);
  assert.equal((await load("app/api/progress/[mediaId]/route.ts").POST(req({ position: 20, duration: 100 }, "POST"), mediaParams)).status, 404);
  assert.equal((await load("app/api/media/[id]/view/route.ts").POST(req({}, "POST"), params("owner-hidden"))).status, 404);
  assert.equal((await load("app/api/playlists/[id]/items/route.ts").POST(req({ mediaId: "owner-hidden" }, "POST"), params("list"))).status, 404);
});

test("기존 DB는 영상을 유지하며 공개 기본값을 추가하고 중복 초기화에도 안전", async () => {
  const legacy = new PrismaClient({ datasources: { db: { url: `file:${path.join(tempDir, "legacy.db").replace(/\\/g, "/")}` } } });
  try {
    await legacy.$executeRawUnsafe('CREATE TABLE "Media" ("id" TEXT PRIMARY KEY, "title" TEXT)');
    await legacy.$executeRawUnsafe('INSERT INTO "Media" ("id", "title") VALUES (\'legacy\', \'existing\')');
    const core = modules({ "@/lib/prisma": { prisma: legacy } })("lib/media-schema.ts");
    await Promise.all([core.ensureMediaVisibilitySchema(), core.ensureMediaVisibilitySchema()]);
    const rows = await legacy.$queryRawUnsafe('SELECT * FROM "Media"');
    assert.equal(rows[0].title, "existing");
    assert.equal(rows[0].isHidden, false);
    await modules({ "@/lib/prisma": { prisma: legacy } })("lib/media-schema.ts").ensureMediaVisibilitySchema();
    assert.equal((await legacy.$queryRawUnsafe('SELECT COUNT(*) AS count FROM "Media"'))[0].count, 1n);
  } finally { await legacy.$disconnect(); }
});

test("시크릿 쿠키는 서명과 로그인 세션에 묶이며 로그인·로그아웃 때 삭제", async () => {
  const jose = await import("jose");
  const values = new Map();
  const options = new Map();
  const store = { get: name => values.has(name) ? { value: values.get(name) } : undefined, set: (name, value, config) => { values.set(name, value); options.set(name, config); }, delete: name => values.delete(name) };
  const core = modules({ jose, "next/headers": { cookies: async () => store } })("lib/session.ts");
  await core.login(owner);
  assert.equal((await core.getSession()).secretMode, false);
  await core.setSecretMode(true);
  assert.equal((await core.getSession()).secretMode, true);
  assert.equal(options.get(core.SECRET_MODE_COOKIE).httpOnly, true);
  assert.equal(options.get(core.SECRET_MODE_COOKIE).expires, undefined);
  const mode = values.get(core.SECRET_MODE_COOKIE);
  assert.equal(await core.isSecretMode(values.get("session"), "forged"), false);
  const otherToken = await core.encrypt({ ...other, expires: new Date(Date.now() + 100000) });
  assert.equal(await core.isSecretMode(otherToken, mode), false);
  await core.login(other);
  assert.equal(values.has(core.SECRET_MODE_COOKIE), false);
  await core.setSecretMode(true);
  await core.logout();
  assert.equal(values.has(core.SECRET_MODE_COOKIE), false);
  assert.equal(await core.getSession(), null);
});

test("숨기기 요청의 빈 응답·HTML 오류 응답은 JSON 파싱 오류 없이 한국어로 안내", async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  const { privacyRequest } = modules({})("lib/privacy-request.ts");
  global.fetch = async () => new Response(null, { status: 500 });
  await assert.rejects(privacyRequest("/visibility", "PATCH", { isHidden: true }), /서버를 다시 시작.*HTTP 500/);
  global.fetch = async () => new Response("<html>Error</html>", { status: 401 });
  await assert.rejects(privacyRequest("/visibility", "PATCH", { isHidden: true }), /다시 로그인/);
  global.fetch = async () => new Response(null, { status: 200 });
  await assert.rejects(privacyRequest("/visibility", "PATCH", { isHidden: true }), /숨기기 상태를 확인/);
  global.fetch = async () => Response.json({ isHidden: true });
  await privacyRequest("/visibility", "PATCH", { isHidden: true });
});

test("숨기기 서버 내부 오류도 빈 응답이나 DB 상세 정보 대신 JSON으로 안내", async () => {
  const api = modules({
    "@/lib/prisma": { prisma: { media: { findFirst: async () => { throw new Error("private DB details"); } } } },
    "@/lib/api-auth": { getSessionUser: async () => owner },
  })("app/api/media/[id]/visibility/route.ts");
  const result = await api.PATCH(req({ isHidden: true }), params("public"));
  assert.equal(result.status, 500);
  const body = await result.json();
  assert.match(body.error, /서버를 다시 시작/);
  assert.ok(!body.error.includes("private"));
});

test("파일 선택 목록도 숨긴 영상 파일·썸네일·자막을 일반 모드에 노출하지 않는다", async () => {
  const api = load("app/api/fs/route.ts");
  user = owner;
  const url = `http://local/api/fs?path=${encodeURIComponent(mediaDir)}`;
  assert.equal((await api.GET(new Request(url))).status, 403);
  user = admin;
  assert.deepEqual((await (await api.GET(new Request(url))).json()).items, []);
  user = { ...admin, secretMode: true };
  assert.equal((await (await api.GET(new Request(url))).json()).items.length, 3);
});

test("가사 저장·싱크는 등록자·관리자만 허용하고 잘못된 입력은 거절하며 숨긴 가사는 보호한다", async () => {
  const api = load("app/api/media/[id]/route.ts");
  await db.media.create({ data: { id: "lyrics-video", title: "lyrics-test", type: "VIDEO", filePath: "/media/test.mp4", userId: owner.id } });
  user = null;
  assert.equal((await api.PATCH(req({ lyrics: "가사" }), params("lyrics-video"))).status, 401);
  user = other;
  assert.equal((await api.PATCH(req({ lyrics: "가사" }), params("lyrics-video"))).status, 403);
  user = owner;
  for (const body of [{ lyrics: "[00:99]오류" }, { lyrics: 123 }, { lyricsOffsetMs: "500" }, { lyricsOffsetMs: 3600001 }]) {
    assert.equal((await api.PATCH(req(body), params("lyrics-video"))).status, 400);
  }
  assert.equal((await db.media.findUnique({ where: { id: "lyrics-video" } })).lyrics, null);
  const content = "[00:01.00]가사 A\n[00:05.00]가사 B";
  assert.equal((await api.PATCH(req({ lyrics: content, lyricsOffsetMs: 500 }), params("lyrics-video"))).status, 200);
  user = admin;
  assert.equal((await api.PATCH(req({ lyricsOffsetMs: 1000 }), params("lyrics-video"))).status, 200);
  const saved = await db.media.findUnique({ where: { id: "lyrics-video" } });
  assert.equal(saved.lyrics, content);
  assert.equal(saved.lyricsOffsetMs, 1000);
  user = owner;
  assert.equal((await api.PATCH(req({ memo: "메모만 변경" }), params("lyrics-video"))).status, 200);
  assert.equal((await db.media.findUnique({ where: { id: "lyrics-video" } })).lyrics, content);
  await db.media.update({ where: { id: "lyrics-video" }, data: { isHidden: true } });
  assert.equal((await api.PATCH(req({ lyricsOffsetMs: 0 }), params("lyrics-video"))).status, 404);
  const hiddenExport = await (await load("app/api/library/export/route.ts").GET()).json();
  assert.ok(!hiddenExport.media.some(m => m.id === "lyrics-video"));
  user = { ...other, secretMode: true };
  assert.equal((await api.PATCH(req({ lyricsOffsetMs: 0 }), params("lyrics-video"))).status, 404);
  user = { ...owner, secretMode: true };
  const exported = await (await load("app/api/library/export/route.ts").GET()).json();
  const item = exported.media.find(m => m.id === "lyrics-video");
  assert.equal(item.lyrics, content);
  assert.equal(item.lyricsOffsetMs, 1000);
  assert.equal((await api.PATCH(req({ lyrics: null, lyricsOffsetMs: 0 }), params("lyrics-video"))).status, 200);
  assert.equal((await db.media.findUnique({ where: { id: "lyrics-video" } })).lyrics, null);
});
