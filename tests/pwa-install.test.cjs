const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { modules, root } = require("./helpers.cjs");

const { evaluatePwaInstallSupport, isIosSafariBrowser } = modules()("lib/pwa-install.ts");

test("PWA 설치 안내는 지원되는 HTTPS 환경에서만 노출되고 HTTP·설치됨·닫음·미지원은 숨긴다", () => {
  // 1. 일반 HTTPS Chromium (beforeinstallprompt 가능)
  assert.equal(evaluatePwaInstallSupport({
    isSecureContext: true,
    isStandalone: false,
    hasDeferredPrompt: true,
    isIosSafari: false,
    dismissed: false,
  }), "prompt");

  // 2. iOS Safari HTTPS
  assert.equal(evaluatePwaInstallSupport({
    isSecureContext: true,
    isStandalone: false,
    hasDeferredPrompt: false,
    isIosSafari: true,
    dismissed: false,
  }), "ios-hint");

  // 3. 이미 설치된 앱 (standalone)
  assert.equal(evaluatePwaInstallSupport({
    isSecureContext: true,
    isStandalone: true,
    hasDeferredPrompt: true,
    isIosSafari: false,
    dismissed: false,
  }), "hidden");

  // 4. HTTP LAN 접속 (비보안 컨텍스트)
  assert.equal(evaluatePwaInstallSupport({
    isSecureContext: false,
    isStandalone: false,
    hasDeferredPrompt: true,
    isIosSafari: true,
    dismissed: false,
  }), "hidden");

  // 5. 닫기 처리한 사용자
  assert.equal(evaluatePwaInstallSupport({
    isSecureContext: true,
    isStandalone: false,
    hasDeferredPrompt: true,
    isIosSafari: false,
    dismissed: true,
  }), "hidden");

  // 6. 설치 불가 브라우저
  assert.equal(evaluatePwaInstallSupport({
    isSecureContext: true,
    isStandalone: false,
    hasDeferredPrompt: false,
    isIosSafari: false,
    dismissed: false,
  }), "hidden");

  assert.equal(isIosSafariBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), true);
  assert.equal(isIosSafariBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1"), false);
});

test("서비스 워커(sw.js)는 /api·Range·HTML 문서를 캐시하지 않고 로그아웃 캐시 정리를 지원한다", () => {
  const sw = fs.readFileSync(path.join(root, "public", "sw.js"), "utf8");
  assert.match(sw, /request\.headers\.has\("range"\)/);
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(sw, /request\.mode === "navigate"/);
  assert.match(sw, /CLEAR_USER_CACHES/);
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /addEventListener\("notificationclick"/);
});
