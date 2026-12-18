const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, randomBytes } = require("node:crypto");
const { modules } = require("./helpers.cjs");

function clientSubscriptionKeys() {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const rawPub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]);
  return {
    p256dh: rawPub.toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

test("VAPID 헤더와 RFC 8291 aes128gcm 암호화 페이로드를 외부 의존성 없이 생성한다", () => {
  const { generateVapidKeys, createVapidAuthHeader, encryptWebPushPayload } = modules()("lib/web-push-crypto.ts");
  const vapid = generateVapidKeys();
  assert.equal(Buffer.from(vapid.publicKey, "base64url").length, 65);

  const authHeaders = createVapidAuthHeader({
    endpoint: "https://fcm.googleapis.com/fcm/send/example-token",
    subject: "mailto:admin@example.com",
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    nowSec: 1_700_000_000,
  });
  assert.match(authHeaders.authorization, /^vapid t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+, k=/);
  assert.equal(authHeaders.cryptoKey, `p256ecdsa=${vapid.publicKey}`);

  const client = clientSubscriptionKeys();
  const encrypted = encryptWebPushPayload(JSON.stringify({ title: "Media Archive 새 소식", body: "1건", url: "/" }), client.p256dh, client.auth);
  assert.ok(Buffer.isBuffer(encrypted));
  // 16(salt) + 4(rs) + 1(idlen=65) + 65(server pub) + ciphertext + 16(tag)
  assert.ok(encrypted.length > 102);
  assert.equal(encrypted.readUInt32BE(16), 4096);
  assert.equal(encrypted.readUInt8(20), 65);
});

test("웹 푸시 모의 발송: 초기 꺼짐·하루 1회 제한·만료 구독 정리·계정 전환 격리·팔로우 재검사·비민감 요약을 검증한다", async () => {
  const settingsMap = new Map();
  let followed = new Map([
    ["user-a", ["p1"]],
    ["user-b", ["p1"]],
  ]);
  let feedByUser = {
    "user-a": {
      items: [
        {
          id: "artist-new:p1:vid-secret-title",
          kind: "artist-new",
          title: "아일릿 비밀 제목이 절대 푸시에 들어가면 안 됨",
          detail: "비공개 세부 내용",
          href: "/play/vid-secret-title",
          artistId: "p1",
          time: Date.parse("2026-12-18T00:00:00Z"),
          unread: true,
          count: 1,
        },
      ],
      unreadCount: 1,
    },
    "user-b": { items: [], unreadCount: 0 },
  };

  const prisma = {
    settings: {
      findUnique: async ({ where }) => settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null,
      findMany: async ({ where }) => {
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

  const { generateVapidKeys } = modules()("lib/web-push-crypto.ts");
  const vapid = generateVapidKeys();
  const config = {
    configured: true,
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: "mailto:admin@example.com",
  };

  const webPush = modules({
    "@/lib/prisma": { prisma },
    "@/lib/artist-follow": { followedArtistIds: async userId => followed.get(userId) ?? [] },
    "@/lib/work-center-feed": { getWorkCenterFeed: async user => feedByUser[user.id] ?? { items: [], unreadCount: 0 } },
  })("lib/web-push.ts");

  const userA = { id: "user-a", username: "a", role: "USER", secretMode: false };
  const userB = { id: "user-b", username: "b", role: "USER", secretMode: false };
  const day1 = new Date("2026-12-18T01:00:00Z");

  // 1. 최초 상태는 꺼짐(disabled)
  const initialPrefs = await webPush.getWebPushPrefs(userA.id);
  assert.equal(initialPrefs.enabled, false);
  const resDisabled = await webPush.sendWebPushDigestForUser(userA, { now: day1, config });
  assert.equal(resDisabled.status, "disabled");

  // 2. 서버 키가 없는 환경에서는 unconfigured (앱 내부 알림은 영향 없음)
  const resUnconfigured = await webPush.sendWebPushDigestForUser(userA, {
    now: day1,
    config: { configured: false, publicKey: null, privateKey: null, subject: "" },
  });
  assert.equal(resUnconfigured.status, "unconfigured");

  // 3. 사용자 선택 후 다중 기기 등록 (유효 1대 + 만료 예정 1대)
  await webPush.saveWebPushPrefs(userA.id, { enabled: true, artistIds: ["p1"], kinds: ["artist-new"] });
  const keys1 = clientSubscriptionKeys();
  const keys2 = clientSubscriptionKeys();
  await webPush.upsertPushSubscription(userA.id, {
    endpoint: "https://push.example/device-1",
    ...keys1,
    deviceLabel: "폰",
    now: day1,
  });
  await webPush.upsertPushSubscription(userA.id, {
    endpoint: "https://push.example/expired-device",
    ...keys2,
    deviceLabel: "옛 태블릿",
    now: day1,
  });

  // 잘못된 HTTP endpoint 거부
  assert.equal(await webPush.upsertPushSubscription(userA.id, {
    endpoint: "http://insecure.local/push",
    ...keys1,
  }), null);

  const sentRequests = [];
  const transport = async req => {
    sentRequests.push(req);
    if (req.endpoint.endsWith("/expired-device")) return { status: 410 };
    return { status: 201 };
  };

  const firstSend = await webPush.sendWebPushDigestForUser(userA, { now: day1, config, transport });
  assert.equal(firstSend.status, "sent");
  assert.equal(firstSend.delivered, 1);
  assert.equal(firstSend.expiredRemoved, 1);
  assert.equal(sentRequests.length, 2);
  // 410 만료 구독은 자동 제거되고 유효 기기 1대만 남아야 함
  assert.deepEqual((await webPush.listPushSubscriptions(userA.id)).map(s => s.endpoint), ["https://push.example/device-1"]);

  // 4. 같은 날 두 번째 발송 시 하루 1회 제한(rate_limited)
  const sameDayRetry = await webPush.sendWebPushDigestForUser(userA, {
    now: new Date("2026-12-18T05:00:00Z"),
    config,
    transport,
  });
  assert.equal(sameDayRetry.status, "rate_limited");

  // 5. 다음 날이 되어도 이미 보낸 동일 이벤트(sentEventIds)는 중복 발송하지 않음
  const day2 = new Date("2026-12-19T01:00:00Z");
  const nextDaySameEvent = await webPush.sendWebPushDigestForUser(userA, { now: day2, config, transport });
  assert.equal(nextDaySameEvent.status, "no_events");

  // 6. 새 이벤트가 생겨도 팔로우 해제 후에는 발송 직전 재검사로 제외됨
  feedByUser["user-a"].items.push({
    id: "artist-new:p1:vid-next-day",
    kind: "artist-new",
    title: "다른 제목",
    detail: "세부",
    href: "/play/vid-next-day",
    artistId: "p1",
    time: day2.getTime(),
    unread: true,
    count: 1,
  });
  followed.set("user-a", []);
  const afterUnfollow = await webPush.sendWebPushDigestForUser(userA, { now: day2, config, transport });
  assert.equal(afterUnfollow.status, "no_events");

  // 7. 같은 기기(endpoint)로 계정 전환 로그인 시 이전 계정(userA)에서 자동 제거
  await webPush.upsertPushSubscription(userB.id, {
    endpoint: "https://push.example/device-1",
    ...keys1,
    deviceLabel: "전환 기기",
    now: day2,
  });
  assert.equal((await webPush.listPushSubscriptions(userA.id)).length, 0);
  assert.equal((await webPush.listPushSubscriptions(userB.id)).length, 1);

  // 8. 구독 취소 시 기기 삭제
  assert.equal(await webPush.removePushSubscription(userB.id, "https://push.example/device-1"), 1);
  assert.equal((await webPush.listPushSubscriptions(userB.id)).length, 0);

  // 9. SSRF 및 비표준 포트 차단
  assert.equal(webPush.isValidPushEndpoint("https://127.0.0.1/push"), false);
  assert.equal(webPush.isValidPushEndpoint("https://192.168.0.10/push"), false);
  assert.equal(webPush.isValidPushEndpoint("https://100.64.0.1/push"), false);
  assert.equal(webPush.isValidPushEndpoint("https://push.example:8443/sub"), false);
  assert.equal(webPush.isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/ok-token"), true);
  assert.equal(webPush.isValidPushEndpoint("https://fcm.googleapis.com:443/fcm/send/ok-token"), true);
});

test("웹 푸시 트리거: 발송 실패 시 failed 반환·secretMode=false 강제·DELETE 빈 endpoint 400 차단을 검증한다", async () => {
  const settingsMap = new Map();
  const seenSecretModes = [];
  const day3 = new Date("2026-12-20T01:00:00Z");

  const { generateVapidKeys } = modules()("lib/web-push-crypto.ts");
  const vapid = generateVapidKeys();
  const config = {
    configured: true,
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: "mailto:admin@example.com",
  };

  const prisma = {
    settings: {
      findUnique: async ({ where }) => settingsMap.has(where.key) ? { key: where.key, value: settingsMap.get(where.key) } : null,
      findMany: async ({ where }) => {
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
    user: {
      findMany: async ({ where }) => (where?.id?.in ?? []).map(id => ({ id, username: id, role: "ADMIN" })),
    },
  };

  const webPush = modules({
    "@/lib/prisma": { prisma },
    "@/lib/artist-follow": { followedArtistIds: async () => ["p1"] },
    "@/lib/work-center-feed": {
      getWorkCenterFeed: async user => {
        seenSecretModes.push(user.secretMode);
        return {
          items: [{
            id: "artist-new:p1:v1",
            kind: "artist-new",
            title: "새 영상 1건",
            detail: "미리보기",
            href: "/play/v1",
            artistId: "p1",
            time: day3.getTime(),
            unread: true,
            count: 1,
          }],
          unreadCount: 1,
        };
      },
    },
  })("lib/web-push.ts");

  const client = clientSubscriptionKeys();
  await webPush.saveWebPushPrefs("u1", { enabled: true, artistIds: ["p1"], kinds: ["artist-new"] });
  await webPush.upsertPushSubscription("u1", { endpoint: "https://push.example/d1", ...client, now: day3 });

  // 발송이 모두 실패하면 failed 반환
  const failRes = await webPush.sendWebPushDigestForUser(
    { id: "u1", username: "u1", role: "ADMIN", secretMode: true },
    { now: day3, config, transport: async () => ({ status: 502 }) },
  );
  assert.equal(failRes.status, "failed");
  assert.deepEqual(seenSecretModes, [false]);

  // triggerWebPushDigestsForArtist가 대상 사용자에게 발송 수행
  const trigRes = await webPush.triggerWebPushDigestsForArtist("p1", "artist-new", {
    now: day3,
    config,
    transport: async () => ({ status: 201 }),
  });
  assert.deepEqual(trigRes, { attempted: 1, sent: 1 });

  // DELETE /api/push/subscription에서 all !== true일 때 빈 endpoint는 400 거부
  const subRoute = modules({
    "@/lib/api-auth": {
      getSessionUser: async () => ({ id: "u1", username: "u1", role: "USER", secretMode: false }),
      unauthorized: () => new Response("Unauthorized", { status: 401 }),
    },
    "@/lib/web-push": webPush,
  })("app/api/push/subscription/route.ts");

  const emptyDelete = await subRoute.DELETE(new Request("http://local/api/push/subscription", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  }));
  assert.equal(emptyDelete.status, 400);
  // 기존 기기 구독이 지워지지 않았어야 함
  assert.equal((await webPush.listPushSubscriptions("u1")).length, 1);
});
