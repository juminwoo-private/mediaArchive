const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { modules, root } = require("./helpers.cjs");

const { isChunkLoadError, shouldReloadForChunkError, CHUNK_RELOAD_KEY } = modules()("lib/chunk-reload.ts");

test("화면 조각(JS·CSS) 불러오기 실패만 골라낸다", () => {
  assert.equal(isChunkLoadError(new Error("ChunkLoadError: Failed to load chunk /_next/static/chunks/a.js from module 1")), true);
  const named = new Error("Loading chunk 12 failed.");
  named.name = "ChunkLoadError";
  assert.equal(isChunkLoadError(named), true);
  assert.equal(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /x.js")), true);
  assert.equal(isChunkLoadError(new Error("Loading CSS chunk 3 failed")), true);
  assert.equal(isChunkLoadError(new Error("Cannot read properties of undefined")), false);
  assert.equal(isChunkLoadError(null), false);
});

test("새로 고침은 30초에 한 번만 해서 계속 실패해도 무한히 반복하지 않는다", () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const error = new Error("ChunkLoadError: Failed to load chunk x");
  assert.equal(shouldReloadForChunkError(error, storage, 1_000_000), true);
  assert.equal(store.get(CHUNK_RELOAD_KEY), "1000000");
  assert.equal(shouldReloadForChunkError(error, storage, 1_010_000), false);
  assert.equal(shouldReloadForChunkError(error, storage, 1_031_000), true);
  assert.equal(shouldReloadForChunkError(new Error("다른 오류"), storage, 2_000_000), false);
  // 저장소를 쓸 수 없는 창(시크릿 모드 등)에서는 반복 위험이 있으므로 자동으로 하지 않는다
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  assert.equal(shouldReloadForChunkError(error, broken, 3_000_000), false);
});

const source = file => fs.readFileSync(path.join(root, file), "utf8");

test("오류 화면은 조각 불러오기 실패면 새로 고침하고, 앱 전체 오류 화면도 한국어로 새로 고침을 제공한다", () => {
  const page = source("app/error.tsx");
  assert.match(page, /reloadForChunkError\(error\)/);
  assert.match(page, /isChunkLoadError\(error\) \? window\.location\.reload\(\) : unstable_retry\(\)/);
  const global = source("app/global-error.tsx");
  assert.match(global, /<html lang="ko">/);
  assert.match(global, /window\.location\.reload\(\)/);
  assert.match(global, /reloadForChunkError\(error\)/);
});

test("저장한 보기 표 만들기가 한 번 실패해도 다음 요청에서 다시 시도한다", () => {
  assert.match(source("lib/saved-views.ts"), /\.catch\(error => \{ ready = undefined; throw error; \}\)/);
});
