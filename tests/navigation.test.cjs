const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const load = modules();
const { loginDestination, loginHref } = load("lib/login-return.ts");
const { activeNavHref } = load("lib/nav-context.ts");

test("login returns to the intended page with its query and hash", () => {
  const target = "/play/v1?from=library&q=%EC%95%84%EC%9D%B4%EC%9C%A0#comments";
  const login = new URL(loginHref(target), "https://archive.example");
  assert.equal(login.pathname, "/login");
  assert.equal(loginDestination(login.searchParams), target);
  assert.equal(loginDestination(new URLSearchParams({ next: "/assistant" })), "/assistant");
  assert.equal(loginDestination(new URLSearchParams({ artist: "/persons/iu?albums=1#discography" })), "/persons/iu?albums=1#discography");
  assert.equal(loginDestination(new URLSearchParams({ artist: "/play/v1" })), "/");
});

test("login return URLs cannot leave the app or redirect back to authentication", () => {
  for (const next of [
    "https://other.example", "//other.example", "/\\other.example",
    "/x/..//other.example", "/%2e//other.example", "/\n/other.example",
    "/login", "/register", "/api/auth/logout",
  ]) {
    assert.equal(loginDestination(new URLSearchParams({ next })), "/", next);
    assert.equal(loginHref(next), "/login", next);
  }
  assert.equal(loginDestination(new URLSearchParams({ next: "//other.example", artist: "/persons/iu" })), "/persons/iu");
});

test("nested pages and playback tell the menu which section they came from", () => {
  for (const [pathname, query, expected] of [
    ["/persons/iu", "", "/library"],
    ["/persons/iu/mindmap", "", "/library"],
    ["/discover/archive", "", "/discover"],
    ["/playlists/mix", "", "/playlists"],
    ["/play/v1", "", "/"],
    ["/play/v1", "from=library", "/library"],
    ["/play/v1", "from=home&person=iu", "/"],
    ["/play/v1", "person=iu", "/library"],
    ["/play/v1", "list=mix", "/playlists"],
    ["/play/v1", "from=playlists", "/playlists"],
    ["/play/v1", "return=%2Fplaylists%2Fmix", "/playlists"],
    ["/play/v1", "return=%2Flibrary%3Fpage%3D3", "/library"],
    ["/play/v1", "return=%2F%2Fother.example", "/"],
  ]) {
    assert.equal(activeNavHref(pathname, new URLSearchParams(query)), expected, pathname + "?" + query);
  }
});
