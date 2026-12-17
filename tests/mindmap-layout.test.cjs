const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const cache = new Map();

function loadTs(relPath) {
  const fullPath = path.resolve(root, relPath);
  if (cache.has(fullPath)) return cache.get(fullPath);

  const mod = new Module(fullPath, module);
  mod.paths = Module._nodeModulePaths(path.dirname(fullPath));
  const baseRequire = mod.require.bind(mod);
  mod.require = reqPath => {
    if (reqPath.startsWith(".")) {
      const tsCandidate = path.resolve(path.dirname(fullPath), `${reqPath}.ts`);
      if (fs.existsSync(tsCandidate)) {
        return loadTs(path.relative(root, tsCandidate));
      }
    }
    return baseRequire(reqPath);
  };

  cache.set(fullPath, mod.exports);
  const compiled = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  mod._compile(compiled, fullPath);
  return mod.exports;
}

const {
  MINDMAP_CENTER,
  UNASSIGNED_PERSON_ID,
  UNTAGGED_GROUP_ID,
  VIDEO_CARD_HEIGHT,
  VIDEO_CARD_WIDTH,
  buildMindmapDrilldown,
  buildMindmapOverview,
  computeFitTransform,
  computePinchTransform,
} = loadTs("lib/mindmap-layout.ts");

function makeSampleData() {
  const items = [];
  for (let i = 1; i <= 35; i++) {
    const pid = `p${i}`;
    const pname = i === 1 ? "카리나" : i === 2 ? "아린" : `아티스트${i}`;
    const videoCount = i === 1 ? 20 : i === 2 ? 5 : 1;
    for (let v = 1; v <= videoCount; v++) {
      items.push({
        id: `${pid}-v${v}`,
        title: v <= 4 ? `[4K] ${pname} - Supernova 직캠 ${v}` : `${pname} 무대 클립 ${v}`,
        memo: null,
        thumbnailPath: `thumb/${pid}-${v}.jpg`,
        durationSec: 185,
        height: 2160,
        viewCount: 1000 + v * 50,
        person: { id: pid, name: pname, profileImage: null },
        tags: v % 2 === 0 ? ["직캠", "4K"] : ["라이브", "음방"],
        hasNew: i <= 2,
      });
    }
  }
  // 인물 미분류 & 태그 없음 영상 추가
  items.push({
    id: "unassigned-1",
    title: "무대 모음 직캠",
    memo: null,
    thumbnailPath: null,
    durationSec: 120,
    height: 1080,
    viewCount: 300,
    person: null,
    tags: [],
  });
  return items;
}

test("buildMindmapOverview(person): 35명 인물 다중 링 배치·크기 상한·미분류 처리 검증", () => {
  const items = makeSampleData();
  const graph = buildMindmapOverview(items, { groupBy: "person" });

  assert.equal(graph.groupBy, "person");
  assert.equal(graph.nodes.length, 36); // 35명 + 미분류 1
  assert.equal(graph.edges.length, 36);

  const karina = graph.nodes.find(n => n.id === "p1");
  const artist35 = graph.nodes.find(n => n.id === "p35");
  const unassigned = graph.nodes.at(-1);

  assert.ok(karina && artist35 && unassigned);
  assert.equal(karina.count, 20);
  assert.ok(karina.size > artist35.size);
  assert.ok(karina.size <= 82);
  assert.equal(unassigned.id, UNASSIGNED_PERSON_ID);

  for (const n of graph.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    assert.notEqual(n.x === MINDMAP_CENTER.x && n.y === MINDMAP_CENTER.y, true);
  }
});

test("buildMindmapOverview(search): 실시간 검색어 매칭 노드는 강조되고 나머지는 dimmed 처리", () => {
  const items = makeSampleData();
  const graph = buildMindmapOverview(items, { groupBy: "person", search: "카리" });

  const karina = graph.nodes.find(n => n.id === "p1");
  const arin = graph.nodes.find(n => n.id === "p2");

  assert.equal(karina.matched, true);
  assert.equal(karina.dimmed, false);
  assert.equal(arin.matched, false);
  assert.equal(arin.dimmed, true);
});

test("buildMindmapDrilldown(person): 태그 가지·영상 상한·overflowCount·유사 인물 연결 검증", () => {
  const items = makeSampleData();
  const drill = buildMindmapDrilldown(items, { focusId: "p1", groupBy: "person" });

  assert.ok(drill);
  assert.equal(drill.center.label, "카리나");
  assert.equal(drill.totalMatchedVideos, 20);
  assert.ok(drill.branches.length >= 2);
  assert.ok(drill.videos.length <= 16);
  assert.equal(drill.videos.length + drill.overflowCount, 20);
  assert.ok(drill.peers.length > 0 && drill.peers.length <= 4);
  assert.equal(drill.peers.some(p => p.id === "p1"), false);
});

test("buildMindmapOverview/Drilldown(tag): 태그 중심 조감과 태그 없는 영상·인물 분기 처리", () => {
  const items = makeSampleData();
  const overview = buildMindmapOverview(items, { groupBy: "tag" });

  assert.ok(overview.nodes.some(n => n.id === "직캠"));
  assert.ok(overview.nodes.some(n => n.id === UNTAGGED_GROUP_ID));

  const tagDrill = buildMindmapDrilldown(items, { focusId: "직캠", groupBy: "tag" });
  assert.ok(tagDrill);
  assert.equal(tagDrill.center.kind, "tag");
  assert.ok(tagDrill.branches.length > 0);
  assert.ok(tagDrill.videos.length > 0);
});

test("QA 회귀 검증: person.profileImage 반영 및 드릴다운 상한 소진 시 빈 가지 미생성", () => {
  const richItems = Array.from({ length: 24 }, (_, idx) => ({
    id: `v-${idx}`,
    title: `클립 ${idx}`,
    memo: null,
    thumbnailPath: null,
    durationSec: 60,
    height: 1080,
    viewCount: 100 - idx,
    person: { id: "artist-1", name: "윈터", profileImage: "/uploads/winter.jpg" },
    tags: [`태그${idx % 6}`],
  }));

  const overview = buildMindmapOverview(richItems, { groupBy: "person" });
  assert.match(overview.nodes[0].photo, /^\/api\/persons\/artist-1\/image\?v=[a-z0-9]+$/);

  const drill = buildMindmapDrilldown(richItems, { focusId: "artist-1", groupBy: "person" });
  assert.ok(drill);
  assert.equal(drill.center.photo, overview.nodes[0].photo);
  assert.equal(drill.videos.length, 16);
  for (const branch of drill.branches) {
    assert.ok(drill.videos.some(v => v.branchId === branch.id), `빈 가지가 남으면 안 됩니다: ${branch.label}`);
  }
});

test("비겹침 검증: 드릴다운 16편 최악 밀도에서 영상·가지·허브 간 겹침이 없다", () => {
  const richItems = Array.from({ length: 24 }, (_, idx) => ({
    id: `v-${idx}`,
    title: `클립 ${idx}`,
    memo: null,
    thumbnailPath: null,
    durationSec: 60,
    height: 1080,
    viewCount: 100 - idx,
    person: { id: "artist-1", name: "윈터", profileImage: null },
    tags: [`태그${idx % 6}`],
  }));

  const drill = buildMindmapDrilldown(richItems, { focusId: "artist-1", groupBy: "person" });
  assert.ok(drill);
  assert.equal(drill.videos.length, 16);

  // 영상 카드끼리 겹치지 않음 (카드 폭 144×120 + 최소 여백)
  for (let i = 0; i < drill.videos.length; i++) {
    for (let j = i + 1; j < drill.videos.length; j++) {
      const a = drill.videos[i];
      const b = drill.videos[j];
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      assert.ok(
        dx >= VIDEO_CARD_WIDTH + 8 || dy >= VIDEO_CARD_HEIGHT + 8,
        `영상 카드 겹침 감지: ${a.media.id}(${a.x},${a.y}) vs ${b.media.id}(${b.x},${b.y}) [dx=${dx}, dy=${dy}]`,
      );
    }
  }

  // 영상 카드와 가지 알약·중심 허브·유사 인물 간 겹침 없음
  for (const v of drill.videos) {
    for (const branch of drill.branches) {
      const dx = Math.abs(v.x - branch.x);
      const dy = Math.abs(v.y - branch.y);
      assert.ok(
        dx >= VIDEO_CARD_WIDTH / 2 + 65 || dy >= VIDEO_CARD_HEIGHT / 2 + 18,
        `영상-가지 겹침: ${v.media.id} vs ${branch.label}`,
      );
    }
    const cdx = Math.abs(v.x - drill.center.x);
    const cdy = Math.abs(v.y - drill.center.y);
    assert.ok(
      cdx >= VIDEO_CARD_WIDTH / 2 + 52 || cdy >= VIDEO_CARD_HEIGHT / 2 + 52,
      `영상-중심 겹침: ${v.media.id}`,
    );
    for (const peer of drill.peers) {
      const pdx = Math.abs(v.x - peer.x);
      const pdy = Math.abs(v.y - peer.y);
      assert.ok(
        pdx >= VIDEO_CARD_WIDTH / 2 + 40 || pdy >= VIDEO_CARD_HEIGHT / 2 + 40,
        `영상-유사인물 겹침: ${v.media.id} vs ${peer.label}`,
      );
    }
    assert.ok(v.x - VIDEO_CARD_WIDTH / 2 >= drill.bounds.minX);
    assert.ok(v.x + VIDEO_CARD_WIDTH / 2 <= drill.bounds.maxX);
    assert.ok(v.y - VIDEO_CARD_HEIGHT / 2 >= drill.bounds.minY);
    assert.ok(v.y + VIDEO_CARD_HEIGHT / 2 <= drill.bounds.maxY);
  }
});

test("computeFitTransform 무클리핑 검증: 데스크톱·컴팩트·모바일·전체화면 모두 bounds가 안전 여백 안에 들어온다", () => {
  const richItems = Array.from({ length: 24 }, (_, idx) => ({
    id: `v-${idx}`,
    title: `클립 ${idx}`,
    memo: null,
    thumbnailPath: null,
    durationSec: 60,
    height: 1080,
    viewCount: 100 - idx,
    person: { id: "artist-1", name: "윈터", profileImage: null },
    tags: [`태그${idx % 6}`],
  }));

  const drill = buildMindmapDrilldown(richItems, { focusId: "artist-1", groupBy: "person" });
  assert.ok(drill);

  const viewports = [
    { name: "desktop", w: 1100, h: 540, maxZoom: 1.0 },
    { name: "compact", w: 920, h: 460, maxZoom: 1.0 },
    { name: "mobile", w: 375, h: 430, maxZoom: 1.0 },
    { name: "fullscreen", w: 1440, h: 820, maxZoom: 1.2 },
  ];

  const insetTop = 64;
  const insetBottom = 56;
  const insetX = 24;

  for (const vp of viewports) {
    const { zoom, panX, panY } = computeFitTransform({
      viewportWidth: vp.w,
      viewportHeight: vp.h,
      worldWidth: drill.width,
      worldHeight: drill.height,
      bounds: drill.bounds,
      insetTop,
      insetBottom,
      insetX,
      minZoom: 0.2,
      maxZoom: vp.maxZoom,
    });

    const projectX = wx => vp.w / 2 + panX + zoom * (wx - drill.width / 2);
    const projectY = wy => vp.h / 2 + panY + zoom * (wy - drill.height / 2);

    const screenMinX = projectX(drill.bounds.minX);
    const screenMaxX = projectX(drill.bounds.maxX);
    const screenMinY = projectY(drill.bounds.minY);
    const screenMaxY = projectY(drill.bounds.maxY);

    assert.ok(screenMinX >= insetX - 1, `${vp.name} minX 클리핑: ${screenMinX}`);
    assert.ok(screenMaxX <= vp.w - insetX + 1, `${vp.name} maxX 클리핑: ${screenMaxX}`);
    assert.ok(screenMinY >= insetTop - 1, `${vp.name} minY 클리핑: ${screenMinY}`);
    assert.ok(screenMaxY <= vp.h - insetBottom + 1, `${vp.name} maxY 클리핑: ${screenMaxY}`);
  }
});

test("공통 태그 쏠림 완화: 대부분 영상에 공통 태그(#가수)가 있어도 곡명/세부 가지로 나누어 16편을 채운다", () => {
  const illitItems = Array.from({ length: 16 }, (_, idx) => ({
    id: `illit-${idx}`,
    title: `아일릿 - ${idx < 8 ? "Magnetic" : idx < 12 ? "Cherish" : "Tick-Tack"} 직캠 ${idx}`,
    memo: null,
    thumbnailPath: null,
    durationSec: 180,
    height: 2160,
    viewCount: 500 - idx,
    person: { id: "illit", name: "아일릿", profileImage: null },
    tags: ["가수"],
  }));
  illitItems.push({
    id: "illit-16",
    title: "아일릿 ILLIT 'It's Me' 페스티벌",
    memo: null,
    thumbnailPath: null,
    durationSec: 129,
    height: 2160,
    viewCount: 900,
    person: { id: "illit", name: "아일릿", profileImage: null },
    tags: [],
  });

  const drill = buildMindmapDrilldown(illitItems, { focusId: "illit", groupBy: "person" });
  assert.ok(drill);
  assert.equal(drill.totalMatchedVideos, 17);
  assert.ok(drill.branches.length >= 2, `공통 태그 1개로 몰리면 안 됩니다 (branches=${drill.branches.length})`);
  assert.equal(drill.videos.length, 16);
  assert.equal(drill.overflowCount, 1);
});

test("소수 가지 동적 배분: 2가지(15편 + 1편)일 때 4편 제한 없이 16편 전부를 표시한다", () => {
  const skewedItems = [
    ...Array.from({ length: 15 }, (_, idx) => ({
      id: `main-${idx}`,
      title: `무대 직캠 ${idx}`,
      memo: null,
      thumbnailPath: null,
      durationSec: 180,
      height: 1080,
      viewCount: 1000 - idx,
      person: { id: "p-skew", name: "아일릿", profileImage: null },
      tags: ["직캠"],
    })),
    {
      id: "sub-0",
      title: "스페셜 무대",
      memo: null,
      thumbnailPath: null,
      durationSec: 140,
      height: 1080,
      viewCount: 200,
      person: { id: "p-skew", name: "아일릿", profileImage: null },
      tags: ["스페셜"],
    },
  ];

  const drill = buildMindmapDrilldown(skewedItems, { focusId: "p-skew", groupBy: "person" });
  assert.ok(drill);
  assert.equal(drill.branches.length, 2);
  assert.equal(drill.videos.length, 16);
  assert.equal(drill.overflowCount, 0);
});

test("가지 클릭 확장(expandedBranchId) 및 전체 펼치기(showAll) 동작과 비겹침 검증", () => {
  const denseItems = Array.from({ length: 24 }, (_, idx) => ({
    id: `d-${idx}`,
    title: `클립 ${idx}`,
    memo: null,
    thumbnailPath: null,
    durationSec: 120,
    height: 1080,
    viewCount: 1000 - idx,
    person: { id: "artist-dense", name: "윈터", profileImage: null },
    tags: [idx < 14 ? "직캠" : `무대${idx % 3}`],
  }));

  const expandedBranch = buildMindmapDrilldown(denseItems, {
    focusId: "artist-dense",
    groupBy: "person",
    expandedBranchId: "tag:직캠",
  });
  assert.ok(expandedBranch);
  const fancamBranch = expandedBranch.branches.find(b => b.id === "tag:직캠");
  assert.ok(fancamBranch);
  assert.equal(fancamBranch.shownCount, 14);
  assert.equal(fancamBranch.expanded, true);

  const allShown = buildMindmapDrilldown(denseItems, {
    focusId: "artist-dense",
    groupBy: "person",
    showAll: true,
  });
  assert.ok(allShown);
  assert.equal(allShown.videos.length, 24);
  assert.equal(allShown.overflowCount, 0);

  for (let i = 0; i < allShown.videos.length; i++) {
    for (let j = i + 1; j < allShown.videos.length; j++) {
      const a = allShown.videos[i];
      const b = allShown.videos[j];
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      assert.ok(
        dx >= VIDEO_CARD_WIDTH + 8 || dy >= VIDEO_CARD_HEIGHT + 8,
        `전체 펼치기 영상 겹침: ${a.media.id} vs ${b.media.id} (dx=${dx}, dy=${dy})`,
      );
    }
  }
});

test("computePinchTransform: 두 손가락 핀치 시 중점 아래 월드 좌표를 고정한 채 배율을 조절한다", () => {
  const startZoom = 0.8;
  const startPanX = 20;
  const startPanY = -10;
  const midX = 60;
  const midY = 40;

  const res = computePinchTransform({
    startDist: 100,
    currentDist: 200,
    startMidOffsetX: midX,
    startMidOffsetY: midY,
    currentMidOffsetX: midX,
    currentMidOffsetY: midY,
    startZoom,
    startPanX,
    startPanY,
    minZoom: 0.25,
    maxZoom: 1.85,
  });

  assert.equal(res.zoom, 1.6);
  const worldBeforeX = (midX - startPanX) / startZoom;
  const worldAfterX = (midX - res.panX) / res.zoom;
  const worldBeforeY = (midY - startPanY) / startZoom;
  const worldAfterY = (midY - res.panY) / res.zoom;
  assert.ok(Math.abs(worldAfterX - worldBeforeX) <= 1, `pinch X 고정 오차: ${worldBeforeX} vs ${worldAfterX}`);
  assert.ok(Math.abs(worldAfterY - worldBeforeY) <= 1, `pinch Y 고정 오차: ${worldBeforeY} vs ${worldAfterY}`);

  const clamped = computePinchTransform({
    startDist: 100,
    currentDist: 10,
    startMidOffsetX: 0,
    startMidOffsetY: 0,
    currentMidOffsetX: 0,
    currentMidOffsetY: 0,
    startZoom: 0.8,
    startPanX: 0,
    startPanY: 0,
    minZoom: 0.25,
    maxZoom: 1.85,
  });
  assert.equal(clamped.zoom, 0.25);
});

test("RadialMindmap 모바일 일반 모드에서는 세로 스크롤을 통과시키고 전체화면에서만 touch-action: none을 강제한다", () => {
  const css = fs.readFileSync(path.resolve(root, "components/RadialMindmap.module.css"), "utf8");
  const tsx = fs.readFileSync(path.resolve(root, "components/RadialMindmap.tsx"), "utf8");

  assert.match(css, /\.viewport\s*\{[^}]*touch-action:\s*pan-y;/);
  assert.match(css, /\.wrap\.fullscreen\s+\.viewport[\s\S]*?touch-action:\s*none;/);
  assert.match(tsx, /if \(e\.pointerType === "touch" && !fullscreen\) return;/);
});
