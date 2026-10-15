// 영상 추가(/add)와 수정(/edit, 다시 받기) 화면이 함께 쓰는 폼 상수·헬퍼

export const QUALITY_OPTIONS = [
  { value: "best", label: "최고화질", description: "해상도 제한 없음" },
  { value: "1080p", label: "1080p", description: "Full HD" },
  { value: "720p", label: "720p", description: "HD" },
  { value: "480p", label: "480p", description: "용량 절약" },
  { value: "audio", label: "오디오만", description: "MP3" },
] as const;

/** 쉼표로 구분된 태그 입력을 미리보기용 목록으로 변환 (공백·중복 제거) */
export function parseTagInput(input: string): string[] {
  return Array.from(new Set(input.split(",").map(t => t.trim()).filter(Boolean)));
}

/** 영상 추가 "여러 개" 입력: 한 줄에 링크 하나. 빈 줄·같은 링크는 한 번만, 링크가 아닌 줄은 따로 센다 */
export function parseUrlList(text: string): { urls: string[]; invalid: number } {
  const lines = [...new Set(text.split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
  const urls = lines.filter(line => /^https?:\/\/\S+$/i.test(line));
  return { urls, invalid: lines.length - urls.length };
}
