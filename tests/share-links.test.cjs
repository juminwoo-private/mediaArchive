const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

test("관리형 공유 링크 발급·만료·해제·숨김 전환·관련 영상 노출 및 교차 영상 차단을 검증한다", async () => {
  const settingsMap = new Map();
  let mediaById = new Map([
    [
      "public-1",
      {
        id: "public-1",
        title: "아일릿 공개 무대",
        memo: "음악방송 · KBS 뮤직뱅크 · Magnetic",
        filePath: "D:\\Media\\public-1.mp4",
        thumbnailPath: "/media/public-1.webp",
        sourceUrl: null,
        recordedAt: new Date("2024-04-12T00:00:00Z"),
        createdAt: new Date("2024-04-12T09:00:00Z"),
        type: "VIDEO",
        isHidden: false,
        deletedAt: null,
        personId: "p1",
        person: { id: "p1", name: "아일릿", profileImage: null },
        tags: [],
      },
    ],
    [
      "hidden-1",
      {
        id: "hidden-1",
        title: "시크릿 영상",
        memo: null,
        filePath: "D:\\Media\\hidden-1.mp4",
        thumbnailPath: "/media/hidden-1.webp",
        sourceUrl: null,
        recordedAt: null,
        createdAt: new Date("2024-04-13T09:00:00Z"),
        type: "VIDEO",
        isHidden: true,
        deletedAt: null,
        personId: "p1",
        person: { id: "p1", name: "아일릿", profileImage: null },
        tags: [],
      },
    ],
    [
      "related-1",
      {
        id: "related-1",
        title: "아일릿 - Magnetic [인기가요] SBS 240414 방송",
        memo: "음악방송 · SBS 인기가요 · Magnetic",
        filePath: "D:\\Media\\related-1.mp4",
        thumbnailPath: "/media/related-1.webp",
        sourceUrl: null,
        recordedAt: new Date("2024-04-14T00:00:00Z"),
        createdAt: new Date("2024-04-14T09:00:00Z"),
        type: "VIDEO",
        isHidden: false,
        deletedAt: null,
        personId: "p1",
        person: { id: "p1", name: "아일릿", profileImage: null },
        tags: [],
      },
    ],
  ]);

  const matchMedia = (where, row) => {
    if (!where) return true;
    if (Array.isArray(where.AND)) {
      if (!where.AND.every(clause => matchMedia(clause, row))) return false;
    } else if (where.AND && typeof where.AND === "object") {
      if (!matchMedia(where.AND, row)) return false;
    }
    if (Array.isArray(where.OR) && !where.OR.some(clause => matchMedia(clause, row))) return false;
    if (typeof where.id === "string" && row.id !== where.id) return false;
    if (where.id?.not && row.id === where.id.not) return false;
    if (where.personId && row.personId !== where.personId) return false;
    if (where.type && row.type !== where.type) return false;
    if (where.deletedAt === null && row.deletedAt !== null) return false;
    if (where.isHidden === false && row.isHidden !== false) return false;
    return true;
  };

  const prisma = {
    media: {
      findUnique: async ({ where }) => mediaById.get(where.id) ?? null,
      findFirst: async ({ where }) => [...mediaById.values()].find(row => matchMedia(where, row)) ?? null,
      findMany: async ({ where }) => [...mediaById.values()].filter(row => matchMedia(where, row)),
    },
    settings: {
      findUnique: async ({ where }) => settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null,
      findMany: async ({ where }) => {
        if (where?.key?.in) {
          return where.key.in
            .filter(key => settingsMap.has(key))
            .map(key => ({ key, value: settingsMap.get(key) }));
        }
        const prefix = where?.key?.startsWith ?? "";
        return [...settingsMap.entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, value]) => ({ key, value }));
      },
      upsert: async ({ where, create, update }) => {
        settingsMap.set(where.key, settingsMap.has(where.key) ? update.value : create.value);
        return { key: where.key, value: settingsMap.get(where.key) };
      },
    },
  };

  const load = modules({ "@/lib/prisma": { prisma } });
  const {
    createManagedShareLink,
    listManagedShareLinks,
    loadShareRelatedVideos,
    resolveActiveShareLink,
    revokeManagedShareLink,
  } = load("lib/share-links.ts");
  const { loginDestination, loginHref } = load("lib/login-return.ts");

  const secretAdmin = { id: "admin-1", username: "adm", role: "ADMIN", secretMode: true };
  const issuer = { id: "user-1", username: "u1", role: "USER", secretMode: false };
  const otherUser = { id: "user-2", username: "u2", role: "USER", secretMode: false };
  const now = new Date("2026-12-18T00:00:00Z");

  // 1. 시크릿 영상은 권한 없는 일반 사용자에게는 404(not_found), 열람 권한이 있는 secretMode 관리자에게는 403(hidden)
  const hiddenDenied = await createManagedShareLink(secretAdmin, { mediaId: "hidden-1", now });
  assert.equal(hiddenDenied.status, "hidden");
  const hiddenNotFoundForOther = await createManagedShareLink(otherUser, { mediaId: "hidden-1", now });
  assert.equal(hiddenNotFoundForOther.status, "not_found");

  // 2. 일반 로그인 사용자가 공개 영상 공유 링크 발급 (관련 영상 기본 꺼짐)
  const issued = await createManagedShareLink(issuer, {
    mediaId: "public-1",
    startSec: 42,
    expiresIn: "24h",
    now,
  });
  assert.equal(issued.status, "ok");
  assert.equal(issued.link.allowRelated, false);
  assert.equal(issued.link.startSec, 42);

  // 3. 유효 토큰 검증 및 관련 영상 미허용 시 빈 목록
  const resolved = await resolveActiveShareLink(issued.token, new Date("2026-12-18T12:00:00Z"));
  assert.ok(resolved);
  assert.equal(resolved.media.id, "public-1");
  assert.deepEqual(await loadShareRelatedVideos(resolved.media, resolved.record.allowRelated), []);

  // 관련 영상 허용 옵션으로 발급 시 공개 영상만 반환
  const issuedWithRelated = await createManagedShareLink(issuer, {
    mediaId: "public-1",
    allowRelated: true,
    expiresIn: "7d",
    now,
  });
  const resolvedWithRelated = await resolveActiveShareLink(issuedWithRelated.token, now);
  const related = await loadShareRelatedVideos(resolvedWithRelated.media, resolvedWithRelated.record.allowRelated);
  assert.equal(related.length, 1);
  assert.equal(related[0].media.id, "related-1");

  // 4. 만료 시각 경과 시 null
  assert.equal(await resolveActiveShareLink(issued.token, new Date("2026-12-19T00:00:01Z")), null);

  // 5. 다른 사용자가 해제 시도 → forbidden / 발급자 본인 해제 → revoked
  assert.equal(await revokeManagedShareLink(otherUser, issued.link.id), "forbidden");
  assert.equal(await revokeManagedShareLink(issuer, issued.link.id, "public-1", now), "revoked");
  assert.equal(await resolveActiveShareLink(issued.token, now), null);

  // 목록에서도 raw token은 노출되지 않고 active=false 반영
  const links = await listManagedShareLinks(issuer, "public-1", now);
  assert.equal(links.length, 2);
  assert.equal(Object.hasOwn(links[0], "token"), false);

  // 6. 발급 후 원본이 숨김(isHidden) 또는 휴지통(deletedAt) 전환되면 즉시 null 반환
  mediaById.set("public-1", { ...mediaById.get("public-1"), isHidden: true });
  assert.equal(await resolveActiveShareLink(issuedWithRelated.token, now), null);

  mediaById.set("public-1", { ...mediaById.get("public-1"), isHidden: false, deletedAt: now });
  assert.equal(await resolveActiveShareLink(issuedWithRelated.token, now), null);

  // 7. /api/stream 교차 영상 접근 차단 검증
  const streamRoute = modules({
    "@/lib/prisma": { prisma },
    "@/lib/api-auth": { getSessionUser: async () => null },
    "@/lib/media-visibility": { visibleMediaWhere: () => ({ isHidden: false, deletedAt: null }) },
    "@/lib/share-links": {
      resolveActiveShareLink: async tok => (tok === "tok-public-1" ? { record: issuedWithRelated.link, media: { id: "public-1" } } : null),
    },
  })("app/api/stream/route.ts");

  const crossRes = await streamRoute.GET(new Request("http://local/api/stream?id=related-1&type=thumb&share=tok-public-1"));
  assert.equal(crossRes.status, 404);
  assert.equal(crossRes.headers.get("Cache-Control"), "private, no-store");

  const revokedRes = await streamRoute.GET(new Request("http://local/api/stream?id=public-1&type=video&share=badtoken"));
  assert.equal(revokedRes.status, 404);

  // 8. 로그인/회원가입 복귀 경로 검증 (내부 경로만 허용, 외부 차단)
  const backPath = `/s/${issuedWithRelated.token}?t=42&saveLater=1`;
  const href = loginHref(backPath);
  const qs = new URLSearchParams(href.split("?")[1]);
  assert.equal(loginDestination(qs), backPath);
  assert.equal(loginDestination(new URLSearchParams("next=https://evil.example/phish")), "/");
  assert.equal(loginDestination(new URLSearchParams("next=//evil.example")), "/");

  // 9. ?share= 정상 응답에서도 Cache-Control: private, no-store 강제 (해제 후 캐시 잔존 방지)
  mediaById.set("public-1", {
    ...mediaById.get("public-1"),
    isHidden: false,
    deletedAt: null,
    thumbnailPath: "https://i.ytimg.com/vi/public001/hqdefault.jpg",
  });
  const sharedThumbRes = await streamRoute.GET(new Request("http://local/api/stream?id=public-1&type=thumb&share=tok-public-1"));
  assert.equal(sharedThumbRes.status, 307);
  assert.equal(sharedThumbRes.headers.get("Cache-Control"), "private, no-store");

  // 10. 회원가입 복귀·공유 URL 해제 상태 정합성 확인
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "..");
  const watchLaterSrc = fs.readFileSync(path.join(root, "components", "ShareWatchLaterAction.tsx"), "utf8");
  const registerSrc = fs.readFileSync(path.join(root, "app", "register", "page.tsx"), "utf8");
  assert.match(watchLaterSrc, /\/register\?/);
  assert.match(registerSrc, /loginDestination/);
});
