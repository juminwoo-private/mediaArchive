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

test('위키백과 주소 정규화·이미지 허용 및 정보 상자 파싱', () => {
  const wiki = load('lib/namu-wiki.ts');
  const wp = load('lib/wikipedia-profile.ts');
  assert.equal(wiki.normalizeWikipediaUrl('https://ko.m.wikipedia.org/wiki/ITZY?foo=1#bar'), 'https://ko.wikipedia.org/wiki/ITZY');
  assert.equal(wiki.normalizeWikipediaUrl('http://en.wikipedia.org/wiki/Illit'), 'https://en.wikipedia.org/wiki/Illit');
  assert.equal(wiki.normalizeWikipediaUrl('https://evil.example/wiki/ITZY'), null);
  assert.equal(wiki.normalizeWikiUrl('https://namu.wiki/w/ITZY'), 'https://namu.wiki/w/ITZY');
  assert.equal(wiki.isWikiImageUrl('https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a.png'), true);
  assert.equal(wiki.isWikiImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/a.png'), true);
  assert.equal(wiki.isWikiImageUrl('https://evil.example/a.png'), false);

  const html = `
    <table class="infobox vcard">
      <tr><th>소속사</th><td>빌리프랩<sup class="reference">[1]</sup></td></tr>
      <tr><th>구성원</th><td>
        <a href="/wiki/%EC%9C%A4%EC%95%84">윤아</a> ·
        <a href="/wiki/%EB%AA%A8%EC%B9%B4" title="모카">모카</a> ·
        <a class="new" href="/w/index.php?title=Red&redlink=1">없음</a> ·
        <a href="/wiki/File:Logo.png">파일</a>
      </td></tr>
    </table>`;
  const parsed = wp.parseWikipediaInfobox(html, 'ko');
  assert.deepEqual(parsed.facts, [['소속사', '빌리프랩'], ['구성원', '윤아 · 모카 · 없음 · 파일']]);
  assert.deepEqual(parsed.members.map(m => m.name), ['윤아', '모카']);
  assert.equal(decodeURIComponent(parsed.members[0].wikiUrl), 'https://ko.wikipedia.org/wiki/윤아');
});

test('나무위키 HTML 붙여넣기 및 위키백과 검색 API (동음이의 건너뛰기)', async () => {
  const originalFetch = global.fetch;
  let admin = true;
  const htmlFixture = `<link rel="canonical" href="https://namu.wiki/w/아일릿">${fs.readFileSync(path.join(__dirname, 'fixtures/namu-group-members.html'), 'utf8')}`;
  const loadRoute = modules({
    '@/lib/media-files': { ...mediaStub, PERSON_IMAGE_FORMATS: [/^PNG/] },
    '@/lib/api-auth': {
      getSessionUser: async () => admin ? { role: 'ADMIN' } : null,
      isAdmin: user => user?.role === 'ADMIN',
      forbidden: error => Response.json({ error }, { status: 403 }),
    },
  });
  const { POST } = loadRoute('app/api/persons/[id]/profile/fetch/route.ts');

  try {
    // 1. HTML 직접 불러오기 (외부 fetch 없이 오프라인 추출)
    let networkCalls = 0;
    global.fetch = async () => { networkCalls++; throw new Error('network blocked'); };
    const htmlRes = await POST(new Request('http://localhost/profile/fetch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ html: htmlFixture }),
    }));
    assert.equal(htmlRes.status, 200);
    const htmlJson = await htmlRes.json();
    assert.equal(htmlJson.source, 'namu-html');
    assert.equal(decodeURIComponent(htmlJson.wikiUrl), 'https://namu.wiki/w/아일릿');
    assert.equal(htmlJson.members.length, 5);
    assert.equal(networkCalls, 0);

    // 2. 위키백과 이름 검색 (첫 결과가 동음이의어면 (가수) 문서를 우선 선택)
    global.fetch = async url => {
      const target = String(url);
      if (target.includes('list=search')) {
        return Response.json({ query: { search: [{ title: '카리나' }, { title: '카리나 (배우)' }, { title: '카리나 (가수)' }] } });
      }
      if (target.includes('action=parse')) {
        const parsedTitle = decodeURIComponent(new URL(target).searchParams.get('page') || '');
        if (parsedTitle === '카리나') return Response.json({ parse: { title: '카리나', text: '' } });
        return Response.json({ parse: { title: '카리나 (가수)', text: '<table class="infobox"><tr><th>소속사</th><td>SM</td></tr></table>' } });
      }
      if (target.includes('/page/summary/')) {
        if (target.includes(encodeURIComponent('카리나_(가수)'))) {
          return Response.json({
            type: 'standard',
            extract: '에스파의 멤버이다.',
            thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/karina.png' },
            content_urls: { desktop: { page: 'https://ko.wikipedia.org/wiki/%EC%B9%B4%EB%A6%AC%EB%82%98_(%EA%B0%80%EC%88%98)' } },
          });
        }
        return Response.json({ type: 'disambiguation', extract: '동음이의어' });
      }
      if (target.startsWith('https://thumb.wikimedia.org/')) {
        return new Response(Buffer.from('PNG_BYTES'));
      }
      return new Response('not found', { status: 404 });
    };

    const wpRes = await POST(new Request('http://localhost/profile/fetch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'wikipedia', query: '카리나' }),
    }));
    assert.equal(wpRes.status, 200);
    const wpJson = await wpRes.json();
    assert.equal(wpJson.source, 'wikipedia');
    assert.equal(decodeURIComponent(wpJson.wikiUrl), 'https://ko.wikipedia.org/wiki/카리나_(가수)');
    assert.equal(wpJson.summary, '에스파의 멤버이다.');
    assert.deepEqual(wpJson.facts, [['소속사', 'SM']]);
    assert.equal(wpJson.imageUrl, 'https://thumb.wikimedia.org/wikipedia/commons/karina.png');

    admin = false;
    assert.equal((await POST(new Request('http://localhost/profile/fetch', { method: 'POST', body: JSON.stringify({ html: htmlFixture }) }))).status, 403);
  } finally {
    global.fetch = originalFetch;
  }
});

test('프로필 저장은 위키백과 문서 및 멤버 주소를 허용하고 신뢰되지 않은 주소는 거부한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-profile-save-'));
  const db = new PrismaClient({ datasources: { db: { url: `file:${path.join(dir, 'test.db').replaceAll('\\', '/')}` } } });
  try {
    await db.$executeRawUnsafe('CREATE TABLE "Person" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "profileImage" TEXT)');
    await db.person.create({ data: { id: 'itzy', name: '있지' } });
    const loadSave = modules({
      '@/lib/prisma': { prisma: db },
      '@/lib/media-files': mediaStub,
      '@/lib/api-auth': {
        getSessionUser: async () => ({ role: 'ADMIN' }),
        isAdmin: user => user?.role === 'ADMIN',
        forbidden: error => Response.json({ error }, { status: 403 }),
        notFound: error => Response.json({ error }, { status: 404 }),
      },
    });
    const profile = loadSave('lib/person-profile.ts');
    const route = loadSave('app/api/persons/[id]/profile/route.ts');
    const params = { params: Promise.resolve({ id: 'itzy' }) };
    const put = body => route.PUT(new Request('http://localhost/api/persons/itzy/profile', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), params);

    const ok = await put({
      wikiUrl: 'https://ko.wikipedia.org/wiki/ITZY',
      summary: '대한민국의 5인조 걸그룹이다.',
      facts: [['소속사', 'JYP']],
      members: [{ name: '예지', wikiUrl: 'https://ko.wikipedia.org/wiki/예지', birthDate: '', nationality: '', position: '' }],
    });
    assert.equal(ok.status, 200);
    const saved = await profile.getPersonProfile('itzy');
    assert.equal(saved.wikiUrl, 'https://ko.wikipedia.org/wiki/ITZY');
    assert.equal(decodeURIComponent(saved.members[0].wikiUrl), 'https://ko.wikipedia.org/wiki/예지');

    const bad = await put({ wikiUrl: 'https://untrusted.example/wiki/ITZY', summary: '', facts: [] });
    assert.equal(bad.status, 400);
  } finally {
    await db.$disconnect();
    fs.rmSync(path.resolve(dir), { recursive: true, force: true });
  }
});
