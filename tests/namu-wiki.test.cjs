const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { modules } = require('./helpers.cjs');
const mediaStub = { MAX_PERSON_IMAGE_BYTES: 5 * 1024 * 1024, PERSON_IMAGE_FORMATS: [] };
const load = modules({ '@/lib/media-files': mediaStub });
const { parseNamuPage } = load('lib/namu-wiki.ts');
const link = name => `<a href="/w/${encodeURIComponent(name + '(TEST)')}"><strong>${name}</strong></a>`;
const row = (...cells) => `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
const group = content => `<h2><span>2. 멤버</span><a>[편집]</a></h2><table>${content}</table><h3>2.1. 멤버 간 케미</h3>`;

test('실제 그룹 페이지의 별도 멤버 표: 이름·생일·국기와 문서 링크를 같은 사람에 연결한다', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures/namu-group-members.html'), 'utf8');
  const { members } = parseNamuPage(html);
  assert.deepEqual(members.map(m => m.name), ['윤아', '민주', '모카', '원희', '이로하']);
  assert.equal(members[0].birthDate, '2004.01.15');
  assert.equal(members[0].nationality, '대한민국');
  assert.equal(members[2].birthDate, '2004.10.08');
  assert.equal(members[2].nationality, '일본');
  assert.equal(decodeURIComponent(members[2].wikiUrl), 'https://namu.wiki/w/모카(ILLIT)');
  assert.ok(members.every(m => m.position === '')); // 표에 없는 포지션은 만들어 넣지 않는다.
});

test('여러 줄로 나뉜 가로형 멤버 표에서 다음 줄의 생일로 앞사람 정보를 덮어쓰지 않는다', () => {
  const { members } = parseNamuPage(group(row(link('가'), link('나')) + row('2000. 1. 2.', '2001. 3. 4.')
    + row(link('다'), link('라')) + row('2002. 5. 6.', '2003. 7. 8.') + row('포지션', '리더, 보컬', '댄서')));
  assert.deepEqual(members.map(m => [m.name, m.birthDate, m.position]), [
    ['가', '2000.01.02', ''], ['나', '2001.03.04', ''], ['다', '2002.05.06', '리더, 보컬'], ['라', '2003.07.08', '댄서'],
  ]);
});

test('세로형 표의 이름·생년월일·국적·포지션을 읽고 관련 문서·전 멤버를 섞지 않는다', () => {
  const current = group(row('이름', '생년월일', '국적', '포지션') + row(link('현재'), '2000년 2월 3일', '대한민국', '리드보컬'));
  const other = `<table>${row(link('관련'), link('다른그룹'))}</table><h2>전 멤버</h2><table>${row(link('이전'), link('탈퇴'))}</table>`;
  const { members } = parseNamuPage(other + current + '<table>' + row(link('케미'), link('출연자')) + '</table>');
  assert.deepEqual(members.map(m => [m.name, m.birthDate, m.nationality, m.position]), [['현재', '2000.02.03', '대한민국', '리드보컬']]);
});

test('기본 프로필의 구성원 링크만 있는 문서와 개인 프로필을 지원한다', () => {
  const profile = `<table>${row('<strong>소속사</strong>', '테스트')}${row('<strong>구성원</strong>', link('가') + ' · ' + link('나'))}</table>`;
  assert.deepEqual(parseNamuPage(profile).members.map(m => m.name), ['가', '나']);
  assert.deepEqual(parseNamuPage(`<table>${row('<strong>소속 그룹</strong>', link('그룹'))}${row('<strong>출생</strong>', '2000. 1. 1.')}</table>`).members, []);
});

test('소속사 이름에 랩이 들어가도 포지션으로 잘못 표시하지 않는다', () => {
  const { members } = parseNamuPage(group(row(link('가'), link('나')) + row('빌리프랩', '빌리프랩')));
  assert.ok(members.every(m => m.position === ''));
});

test('멤버 링크는 나무위키 문서로 제한하고 저장 형식을 검사한다', () => {
  const { parseMembers, encodeProfileContent, readProfileContent } = modules({ '@/lib/prisma': { prisma: {} }, '@/lib/media-files': mediaStub })('lib/person-profile.ts');
  const member = { name: '이름', wikiUrl: 'https://namu.wiki/w/이름', birthDate: '', nationality: '', position: '' };
  assert.equal(parseMembers([{ ...member, wikiUrl: 'javascript:alert(1)' }]), null);
  assert.equal(parseMembers([{ ...member, wikiUrl: 'https://other.example/w/name' }]), null);
  assert.equal(parseMembers([{ name: '불완전' }]), null);
  assert.equal(parseMembers(Array(51).fill(member)), null);
  assert.deepEqual(readProfileContent('[["출생","2000"]]'), { facts: [['출생', '2000']], members: [] });
  assert.deepEqual(readProfileContent(encodeProfileContent([['소속사', '테스트']], [member])).members, parseMembers([member]));
  assert.deepEqual(readProfileContent('broken JSON'), { facts: [], members: [] });
});

test('가져오기 API가 별도 멤버 표를 편집기에 반환하고 관리자만 요청할 수 있다', async () => {
  const originalFetch = global.fetch;
  let admin = true, calls = 0;
  global.fetch = async () => { calls++; return new Response(fs.readFileSync(path.join(__dirname, 'fixtures/namu-group-members.html'), 'utf8')); };
  try {
    const load = modules({ '@/lib/media-files': mediaStub, '@/lib/api-auth': {
      getSessionUser: async () => admin ? { role: 'ADMIN' } : null,
      isAdmin: user => user?.role === 'ADMIN', forbidden: error => Response.json({ error }, { status: 403 }),
    } });
    const { POST } = load('app/api/persons/[id]/profile/fetch/route.ts');
    const request = () => new Request('http://localhost/profile/fetch', { method: 'POST', body: JSON.stringify({ wikiUrl: 'https://namu.wiki/w/ILLIT' }) });
    const response = await POST(request());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).members.length, 5);
    admin = false;
    assert.equal((await POST(request())).status, 403);
    assert.equal(calls, 1);
  } finally { global.fetch = originalFetch; }
});

test('저장·다시 읽기: 기존 SQLite와 멤버 저장, 이전 화면 호환, 관리자 권한', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'namu-members-test-'));
  const db = new PrismaClient({ datasources: { db: { url: `file:${path.join(dir, 'test.db').replaceAll('\\', '/')}` } } });
  try {
    await db.$executeRawUnsafe('CREATE TABLE "Person" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "profileImage" TEXT)');
    await db.person.create({ data: { id: 'group', name: '테스트 그룹' } });
    let admin = true;
    const parsed = parseNamuPage(fs.readFileSync(path.join(__dirname, 'fixtures/namu-group-members.html'), 'utf8'));
    const load = modules({
      '@/lib/prisma': { prisma: db }, '@/lib/media-files': mediaStub,
      '@/lib/api-auth': { getSessionUser: async () => admin ? { role: 'ADMIN' } : null, isAdmin: user => user?.role === 'ADMIN', forbidden: error => Response.json({ error }, { status: 403 }), notFound: error => Response.json({ error }, { status: 404 }) },
    });
    const profile = load('lib/person-profile.ts');
    const route = load('app/api/persons/[id]/profile/route.ts');
    const params = { params: Promise.resolve({ id: 'group' }) };
    const put = body => route.PUT(new Request('http://localhost/api/persons/group/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), params);
    assert.equal((await put({ summary: '그룹 소개', facts: [['소속사', '테스트']], members: parsed.members })).status, 200);
    const stored = await profile.getPersonProfile('group');
    assert.equal(stored.members.length, 5);
    assert.equal(stored.members[2].nationality, '일본');
    assert.equal((await put({ summary: '수정', facts: [['소속사', '변경']] })).status, 200);
    assert.equal((await profile.getPersonProfile('group')).members.length, 5);
    assert.equal((await put({ members: [{ ...parsed.members[0], wikiUrl: 'https://untrusted.example' }] })).status, 400);
    assert.equal((await profile.getPersonProfile('group')).members.length, 5);
    admin = false;
    assert.equal((await put({ members: [] })).status, 403);
    admin = true;
    assert.equal((await put({ facts: [], members: [] })).status, 200);
    assert.deepEqual((await profile.getPersonProfile('group')).members, []);
    await route.DELETE(new Request('http://localhost'), params);
    assert.equal(await profile.getPersonProfile('group'), null);
  } finally {
    await db.$disconnect();
    const resolved = path.resolve(dir);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('namu-members-test-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
});
