/**
 * 캔버스에 글자를 그리기 전에 화면 글꼴을 받는다.
 * 화면은 쓰는 글자가 든 조각만 받으므로, 이미지에만 나오는 글자는 받아 두지 않으면 다른 서체로 그려진다.
 * text를 주면 그 글자가 든 조각만, 안 주면 모든 조각(약 3MB)을 받는다. 화면을 열 때 바로 그리는 곳은 text를 준다.
 * 조각을 못 받아도 그 글자만 대체 서체로 그리고 저장은 이어 간다.
 */
export async function loadCanvasFonts(text?: string): Promise<void> {
  if (text) await document.fonts.load('400 16px "Pretendard Variable"', text).catch(() => {});
  else await Promise.allSettled([...document.fonts].filter(face => face.family.includes("Pretendard Variable")).map(face => face.load()));
  await document.fonts.ready;
}
