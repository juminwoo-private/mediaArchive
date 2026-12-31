const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { modules, root } = require("./helpers.cjs");

const load = modules();
const { isMhtml, extractHtmlFromMhtml } = load("lib/mhtml.ts");
const { parseNamuPage } = load("lib/namu-wiki.ts");

const html = fs.readFileSync(path.join(__dirname, "fixtures/namu-group-members.html"), "utf8");

// Chrome(휴대폰 "페이지 다운로드")이 저장하는 방식: quoted-printable, 76자에서 =로 줄을 끊음
function quotedPrintable(text) {
  const encoded = [...Buffer.from(text, "utf8")]
    .map(byte => (byte === 0x3d || byte > 0x7e || (byte < 0x20 && byte !== 0x0a && byte !== 0x0d))
      ? "=" + byte.toString(16).toUpperCase().padStart(2, "0")
      : String.fromCharCode(byte))
    .join("")
    .replace(/\r?\n/g, "=0A");
  const lines = [];
  for (let i = 0; i < encoded.length; i += 75) lines.push(encoded.slice(i, i + 75));
  return lines.join("=\r\n");
}

function mhtml({ body, encoding = "quoted-printable", type = "text/html", charset = "utf-8" }) {
  return [
    "From: <Saved by Blink>",
    "Snapshot-Content-Location: https://namu.wiki/w/%EC%8B%9C%ED%97%98",
    "Subject: =?utf-8?Q?=EC=8B=9C=ED=97=98?=",
    "MIME-Version: 1.0",
    "Content-Type: multipart/related;",
    "\ttype=\"text/html\";",
    "\tboundary=\"----MultipartBoundary--abc123----\"",
    "",
    "",
    "------MultipartBoundary--abc123----",
    `Content-Type: ${type}${charset ? `; charset="${charset}"` : ""}`,
    "Content-ID: <frame-1@mhtml.blink>",
    `Content-Transfer-Encoding: ${encoding}`,
    "Content-Location: https://namu.wiki/w/%EC%8B%9C%ED%97%98",
    "",
    body,
    "",
    "------MultipartBoundary--abc123----",
    "Content-Type: image/png",
    "Content-Transfer-Encoding: base64",
    "Content-Location: https://i.namu.wiki/i/a.png",
    "",
    "iVBORw0KGgo=",
    "",
    "------MultipartBoundary--abc123------",
    "",
  ].join("\r\n");
}

test("휴대폰에서 저장한 MHT(quoted-printable)에서 나무위키 HTML을 꺼내면 멤버·프로필을 그대로 읽는다", () => {
  const file = mhtml({ body: quotedPrintable(html) });
  assert.equal(isMhtml(file), true);
  const extracted = extractHtmlFromMhtml(file);
  assert.equal(extracted, html);
  const parsed = parseNamuPage(extracted);
  assert.equal(parsed.members.length, parseNamuPage(html).members.length);
  assert.ok(parsed.members.length > 0);
});

test("base64·인코딩 없는 HTML 부분과 한글도 그대로 꺼낸다", () => {
  const korean = "<html><body><h1>아이유 프로필</h1></body></html>";
  assert.equal(extractHtmlFromMhtml(mhtml({ body: Buffer.from(korean, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"), encoding: "base64" })), korean);
  assert.equal(extractHtmlFromMhtml(mhtml({ body: korean, encoding: "8bit" })), korean);
  // 알 수 없는 문자 집합 이름이면 UTF-8로 읽는다
  assert.equal(extractHtmlFromMhtml(mhtml({ body: quotedPrintable(korean), charset: "x-unknown" })), korean);
});

test("HTML이 아닌 파일은 MHT로 보지 않고, HTML 부분이 없는 MHT는 null", () => {
  assert.equal(isMhtml(html), false);
  assert.equal(isMhtml("<!DOCTYPE html><html></html>"), false);
  const noHtml = mhtml({ body: "plain", type: "text/plain" });
  assert.equal(isMhtml(noHtml), true);
  assert.equal(extractHtmlFromMhtml(noHtml), null);
});

test("인물 정보의 나무위키 파일 선택은 .mht·.mhtml도 받는다", () => {
  const component = fs.readFileSync(path.join(root, "components/PersonProfile.tsx"), "utf8");
  assert.match(component, /accept="[^"]*\.mht,\.mhtml[^"]*"/);
  assert.match(component, /extractHtmlFromMhtml\(/);
});
