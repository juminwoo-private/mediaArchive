const test = require("node:test");
const assert = require("node:assert/strict");
const { modules } = require("./helpers.cjs");

const load = modules();
const { stageWeeks, summarizeStageCollection } = load("lib/stage-guide.ts");
const {
  STAGE_REPORT_PALETTES,
  buildStageCollectionReport,
  formatReportPeriodLabel,
  sanitizeReportCoverUrl,
  truncateTextByWidth,
} = load("lib/stage-collection-report.ts");

test("수집 리포트 빌더는 2단계 집계 결과를 반영하고 0건과 최대 6개 방송 제한을 처리한다", () => {
  const shows = ["kbs", "mbc", "sbs", "mnet", "mbc_m", "sbs_m", "arirang"];
  const appearances = shows.map((show, index) => ({
    show,
    song: "Magnetic",
    date: `2024-04-0${index + 1}`,
    ...(index < 5 ? { mediaId: `m-${show}` } : { sourceUrl: `https://youtu.be/miss00000${index}` }),
  }));

  const weeks = stageWeeks(appearances, "Magnetic");
  const summary = summarizeStageCollection(weeks, shows);
  const report = buildStageCollectionReport({
    artistName: "아일릿 (ILLIT)",
    song: "Magnetic",
    from: "2024-04-01",
    to: "2024-04-30",
    generatedDate: "2026.12.18",
    coverUrl: "/api/stream?id=m-kbs&type=thumb",
    summary,
  });

  assert.equal(report.artistName, "아일릿 (ILLIT)");
  assert.equal(report.songLabel, "Magnetic");
  assert.equal(report.periodLabel, "2024.04.01 ~ 2024.04.30");
  assert.equal(report.summary.confirmed, 7);
  assert.equal(report.summary.owned, 5);
  assert.equal(report.summary.missing, 2);
  assert.equal(report.summary.rate, 71);
  assert.equal(report.summary.byShow.length, 6);
  assert.equal(report.coverUrl, "/api/stream?id=m-kbs&type=thumb");

  // 0건인 경우
  const emptySummary = summarizeStageCollection([], shows);
  const emptyReport = buildStageCollectionReport({
    artistName: "신규가수",
    generatedDate: "2026.12.18",
    summary: emptySummary,
  });
  assert.equal(emptyReport.songLabel, "전체 곡");
  assert.equal(emptyReport.periodLabel, "전체 기간");
  assert.equal(emptyReport.summary.confirmed, 0);
  assert.equal(emptyReport.summary.rate, null);
  assert.deepEqual(emptyReport.summary.byShow, []);
});

test("수집 리포트는 계정 정보·NAS 경로·외부 URL을 포함하지 않고 동일 출처 URL만 허용한다", () => {
  const shows = ["kbs"];
  const summary = summarizeStageCollection(stageWeeks([], ""), shows);
  const report = buildStageCollectionReport({
    artistName: "테스터",
    generatedDate: "2026.12.18",
    coverUrl: "https://external.example.com/photo.jpg",
    summary,
    // 여분의 민감 필드가 전달되더라도 출력 객체에 포함되지 않아야 함
    username: "secret-user",
    filePath: "\\\\NAS\\secret\\video.mp4",
  });

  assert.equal(report.coverUrl, null);
  assert.equal(Object.hasOwn(report, "username"), false);
  assert.equal(Object.hasOwn(report, "filePath"), false);

  assert.equal(sanitizeReportCoverUrl("//evil.example/img.png"), null);
  assert.equal(sanitizeReportCoverUrl("D:\\Media\\thumb.jpg"), null);
  assert.equal(sanitizeReportCoverUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeReportCoverUrl("/media/persons/artist.webp"), "/media/persons/artist.webp");
  assert.equal(formatReportPeriodLabel("2026-01-01", ""), "2026.01.01 ~ 오늘");
});

test("긴 한글/영문 제목 말줄임과 라이트·다크 카드 팔레트가 안전하게 동작한다", () => {
  const measure = str => str.length * 10;
  const shortened = truncateTextByWidth("아주긴한글과English가함께있는노래제목테스트입니다", 120, measure);
  assert.ok(shortened.endsWith("…"));
  assert.ok(measure(shortened) <= 120);
  assert.equal(truncateTextByWidth("짧은제목", 120, measure), "짧은제목");

  assert.notEqual(STAGE_REPORT_PALETTES.light.background, STAGE_REPORT_PALETTES.dark.background);
  assert.ok(STAGE_REPORT_PALETTES.light.ink);
  assert.ok(STAGE_REPORT_PALETTES.dark.ink);
});

test("리포트 카드에 그리는 글자는 모두 먼저 받는 글꼴 조각에 들어 있다", async t => {
  let asked = "";
  const { renderStageCollectionCard } = modules({
    "@/lib/canvas-fonts": { loadCanvasFonts: async text => { asked += text; } },
  })("lib/stage-collection-report.ts");
  const drawn = [];
  const ctx = new Proxy({}, {
    get: (_, key) => key === "fillText" ? text => drawn.push(text)
      : key === "measureText" ? text => ({ width: text.length * 20 })
        : () => ({ addColorStop() {} }),
    set: () => true,
  });
  const previous = global.document;
  global.document = { createElement: () => ({ getContext: () => ctx, toBlob: done => done({}) }) };
  t.after(() => { global.document = previous; });
  for (const appearances of [["kbs", "champion", "seasons"], []]) {
    const summary = summarizeStageCollection(stageWeeks(appearances.map((show, index) => ({ show, song: "곡", date: `2024-04-0${index + 1}`, mediaId: show })), "곡"), appearances);
    const report = buildStageCollectionReport({ artistName: "똠방각하 펲시콜라 아주 긴 이름의 가수", song: "곡", generatedDate: "2026.12.18", summary });
    await renderStageCollectionCard(report, { theme: "light", usePhoto: false, signal: new AbortController().signal });
  }
  assert.ok(drawn.length > 20);
  assert.deepEqual([...new Set(drawn.join(""))].filter(char => char !== " " && !asked.includes(char)), []);
});
