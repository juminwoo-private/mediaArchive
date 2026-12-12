export const collectionFormats = { all: "전체", video: "일반 영상만", shorts: "쇼츠만" } as const;
export type CollectionFormat = keyof typeof collectionFormats;
export type VideoFormat = "video" | "shorts" | "unknown";

export const musicShows = {
  kbs: "KBS 뮤직뱅크",
  mbc: "MBC 음악중심",
  sbs: "SBS 인기가요",
  mnet: "Mnet 엠카운트다운",
  champion: "쇼! 챔피언",
} as const;
export type ShowId = keyof typeof musicShows;
export const showIds = Object.keys(musicShows) as ShowId[];
export type StageFilter = { tracks: string; shows: ShowId[] };
export const trackNames = (input: string) => input.split(/[,，\n]/).map(s => s.trim()).filter(Boolean);

export type CollectionConfig = {
  stage?: StageFilter;
  format: CollectionFormat;
  since: string;
  query: string;
  exclude: string;
  interval: number;
  limit: number;
  reviewOnly: boolean;
  enabled: boolean;
};

export type Candidate = {
  format?: VideoFormat;
  stage?: string;
  stageFilter?: StageFilter;
  id: string;
  title: string;
  channel: string;
  publishedAt: string;
  duration: number;
  reason: string;
};

export type CollectionStatus = {
  config: CollectionConfig | null;
  lastAt: string | null;
  nextAt: string | null;
  note: string;
  pending: Candidate[];
  waiting: number;
  reviewVersion: string;
  cleared: number;
  ignored: number;
  reviewQuery: string;
  registered: number;
  running: boolean;
  configured: boolean;
};

export const koreanDay = (time = Date.now()) => new Date(time + 9 * 3600_000).toISOString().slice(0, 10);
export const startOfDay = (date: string) => Date.parse(date + "T00:00:00+09:00");
export const intervals = [6, 12, 24];

export function parseCollectionConfig(input: unknown): CollectionConfig {
  const data = input as Partial<CollectionConfig> | null;
  const since = data?.since;
  if (!since || typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(since) ||
      !Number.isFinite(startOfDay(since)) || koreanDay(startOfDay(since)) !== since ||
      since < "2005-01-01" || since > koreanDay()) {
    throw new Error("기준일은 2005년 1월 1일부터 오늘 사이의 날짜로 입력해 주세요.");
  }
  if (typeof data.query !== "string" || typeof data.exclude !== "string" ||
      data.query.length > 100 || data.exclude.length > 200 || /[\x00-\x1f]/.test(data.query + data.exclude)) {
    throw new Error("검색어와 제외 단어를 확인해 주세요.");
  }
  const query = data.query.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!/[\p{L}\p{N}]/u.test(query)) throw new Error("인물 이름을 포함한 검색어를 입력해 주세요.");
  const { interval, limit, enabled, reviewOnly } = data;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50 ||
      typeof interval !== "number" || !intervals.includes(interval) ||
      typeof enabled !== "boolean" || typeof reviewOnly !== "boolean") {
    throw new Error("확인 주기와 일일 자동 등록 수를 확인해 주세요.");
  }
  const format = data.format === undefined ? "all" : data.format;
  if (format !== "all" && format !== "video" && format !== "shorts") throw new Error("영상 유형을 선택해 주세요.");
  const config: CollectionConfig = { format, since, query, exclude: data.exclude.trim(), interval, limit, enabled, reviewOnly };
  if (data.stage !== undefined) {
    const { tracks = "", shows } = data.stage ?? {};
    if (typeof tracks !== "string" || tracks.length > 480) throw new Error("곡명은 240자 이내로 입력해 주세요.");
    const songs = trackNames(tracks);
    if ((tracks.trim() && !songs.length) || songs.some(song => !normalize(song))) {
      throw new Error("곡명을 확인하거나 모든 곡을 수집하려면 입력란을 비워 주세요.");
    }
    if (!Array.isArray(shows) || !shows.length || !shows.every(show => showIds.includes(show))) {
      throw new Error("음악방송을 하나 이상 선택해 주세요.");
    }
    // Older saves inserted spaces after commas even when that exceeded the input limit.
    const compact = songs.join(",");
    if (compact.length > 240) throw new Error("곡명은 240자 이내로 입력해 주세요.");
    const spaced = songs.join(", ");
    config.stage = { tracks: spaced.length <= 240 ? spaced : compact, shows: showIds.filter(id => shows.includes(id)) };
  }
  return config;
}

export function searchChanged(prev: CollectionConfig, next: CollectionConfig) {
  return prev.since !== next.since || prev.query !== next.query || prev.exclude !== next.exclude ||
    (prev.format ?? "all") !== (next.format ?? "all") ||
    prev.stage?.tracks !== next.stage?.tracks || prev.stage?.shows.join() !== next.stage?.shows.join();
}

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export function classify(config: CollectionConfig, title: string, description: string, name: string) {
  const text = normalize(title);
  const body = normalize(description);
  const person = normalize(name);
  const terms = config.query.split(" ").map(normalize).filter(Boolean);
  if (config.exclude.split(",").map(normalize).some(word => word && text.includes(word))) return "skip";
  if (!terms.some(word => text.includes(word) || body.includes(word))) return "skip";
  if (!person || !text.includes(person) || !terms.every(word => text.includes(word))) return "review";
  // A short, isolated name can refer to another person.
  if (person.length < 3 && terms.every(word => person.includes(word))) return "review";
  return "auto";
}
