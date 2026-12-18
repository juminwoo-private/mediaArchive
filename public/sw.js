const STATIC_CACHE = "media-archive-pwa-shell-v1";
const ALLOWED_SHELL_PATHS = new Set([
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-icon.png",
]);

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => cache.addAll(["/icon-192.png", "/icon-512.png"]))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== STATIC_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // 영상 스트림·인증 API·개인 썸네일·HTML 문서는 절대 오프라인 캐시하지 않는다.
  if (url.pathname.startsWith("/api/") || request.mode === "navigate") return;
  if (!ALLOWED_SHELL_PATHS.has(url.pathname)) return;

  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request)),
  );
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "CLEAR_USER_CACHES") {
    event.waitUntil(
      caches.keys().then(keys => Promise.all(keys.map(key => caches.delete(key)))).catch(() => {}),
    );
  }
});

self.addEventListener("push", event => {
  let payload = { title: "Media Archive 새 소식", body: "관심 가수의 새 소식이 도착했습니다.", url: "/" };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title: typeof parsed.title === "string" && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === "string" && parsed.body ? parsed.body : payload.body,
          url: typeof parsed.url === "string" && parsed.url.startsWith("/") ? parsed.url : "/",
        };
      }
    }
  } catch { /* 기본 비민감 요약 사용 */ }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetPath = event.notification?.data?.url;
  const safePath = typeof targetPath === "string" && targetPath.startsWith("/") && !targetPath.startsWith("//")
    ? targetPath
    : "/";
  const targetUrl = new URL(safePath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clients => {
      for (const client of clients) {
        if ("focus" in client && client.url.startsWith(self.location.origin)) {
          return client.focus().then(() => ("navigate" in client ? client.navigate(targetUrl) : client));
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
