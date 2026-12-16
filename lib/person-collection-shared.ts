export const collectionFormats = { all: "전체", video: "일반 영상만", shorts: "쇼츠만" } as const;
export type CollectionFormat = keyof typeof collectionFormats;
export type VideoFormat = "video" | "shorts" | "unknown";

export const musicShows = {
  kbs: "KBS 뮤직뱅크",
  mbc: "MBC 음악중심",
  sbs: "SBS 인기가요",
  mnet: "Mnet 엠카운트다운",
  champion: "쇼! 챔피언",
  theShow: "SBS M 더 쇼",
  simply: "아리랑TV 심플리 케이팝",
  seasons: "KBS2 더 시즌즈",
  openConcert: "KBS1 열린음악회",
  musicStage: "KBS1 가요무대",
  space: "EBS 스페이스 공감",
} as const;
export type ShowId = keyof typeof musicShows;
export const showIds = Object.keys(musicShows) as ShowId[];
export const showGroups: { label: string; ids: ShowId[] }[] = [
  { label: "K-POP 음악방송", ids: ["kbs", "mbc", "sbs", "mnet", "champion", "theShow", "simply"] },
  { label: "라이브·가요", ids: ["seasons", "openConcert", "musicStage", "space"] },
];
export type StageFilter = { tracks: string; shows: ShowId[] };
export const trackNames = (input: string) => input.split(/[,，\n]/).map(s => s.trim()).filter(Boolean);

export type CollectionConfig = {
  stage?: StageFilter;
  excludeChannels?: string;
  format: CollectionFormat;
  since: string;
  until?: string;
  query: string;
  aliases?: string;
  exclude: string;
  interval: number;
  limit: number;
  reviewOnly: boolean;
  enabled: boolean;
};

export type Candidate = {
  format?: VideoFormat;
  override?: boolean;
  stage?: string;
  stageFilter?: StageFilter;
  id: string;
  title: string;
  channel: string;
  publishedAt: string;
  duration: number;
  reason: string;
};

export const exclusionLabels = {
  duplicate: "중복 영상", ignored: "사용자가 제외한 영상", pending: "이미 검토 중",
  downloading: "다운로드 중", shorts: "쇼츠 제외", video: "일반 영상 제외",
  unknownFormat: "영상 유형 확인 실패", stage: "무대 조건 불일치", mismatch: "인물·검색어 불일치",
  keyword: "제외 단어", channel: "제외 채널", date: "검색 기간 밖·날짜 미확인",
  live: "라이브·공개 예정", unavailable: "정보 없음·볼 수 없는 영상",
} as const;
export type ExclusionReason = keyof typeof exclusionLabels;
export type Exclusion = { reason: ExclusionReason; video?: Candidate };
export type PreviewOutcome = "register" | "review" | "exclude";
export type CollectionPreview = {
  scanned: number;
  addedToday: number;
  liveAvailable?: boolean;
  counts: Record<PreviewOutcome, number>;
  reasons: Record<PreviewOutcome, Record<string, number>>;
  sample: { video: Candidate; outcome: PreviewOutcome; reason: string }[];
};
export type RunReport = {
  id: string; startedAt: string; updatedAt: string; scanned: number; added: number; waiting: number;
  state: "running" | "completed" | "retry" | "interrupted"; note: string;
  exclusions: Partial<Record<ExclusionReason, number>>;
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
  reviewChannel: string;
  reviewReason: string;
  reviewPage: number;
  reviewMatches: number;
  channels: string[];
  reasons: string[];
  reports: RunReport[];
  reportPage: number;
  reportCount: number;
  registered: number;
  progress: { countFrom?: number; pages: number; scanned: number | null; added: number | null; more: boolean };
  quota: { used: number; limit: number; available: boolean };
  running: boolean;
  configured: boolean;
};

export const koreanDay = (time = Date.now()) => new Date(time + 9 * 3600_000).toISOString().slice(0, 10);
export const startOfDay = (date: string) => Date.parse(date + "T00:00:00+09:00");
export const endOfDay = (date: string) => startOfDay(date) + 24 * 3600_000;
export const intervals = [6, 12, 24];

export function parseCollectionConfig(input: unknown): CollectionConfig {
  const data = input as Partial<CollectionConfig> | null;
  const since = data?.since;
  const today = koreanDay();
  if (!since || typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(since) ||
      !Number.isFinite(startOfDay(since)) || koreanDay(startOfDay(since)) !== since ||
      since < "2005-01-01" || since > today) {
    throw new Error("기준일은 2005년 1월 1일부터 오늘 사이의 날짜로 입력해 주세요.");
  }
  const rawUntil = data?.until;
  let until: string | undefined;
  if (rawUntil !== undefined && rawUntil !== null && rawUntil !== "") {
    if (typeof rawUntil !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawUntil) ||
        !Number.isFinite(startOfDay(rawUntil)) || koreanDay(startOfDay(rawUntil)) !== rawUntil ||
        rawUntil < since || rawUntil > today) {
      throw new Error("종료일은 시작일 이후부터 오늘 사이의 날짜로 입력해 주세요.");
    }
    until = rawUntil;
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
  const config: CollectionConfig = { format, since, ...(until ? { until } : {}), query, exclude: data.exclude.trim(), interval, limit, enabled, reviewOnly };
  if (data.excludeChannels !== undefined) {
    if (typeof data.excludeChannels !== "string" || data.excludeChannels.length > 300 || /[\x00-\x1f]/.test(data.excludeChannels)) {
      throw new Error("제외 채널명은 쉼표로 구분해 300자 이내로 입력해 주세요.");
    }
    config.excludeChannels = trackNames(data.excludeChannels).join(", ");
    if (config.excludeChannels.length > 300) throw new Error("제외 채널명은 300자 이내로 입력해 주세요.");
  }
  if (data.aliases !== undefined) {
    if (typeof data.aliases !== "string" || data.aliases.length > 200 || /[\x00-\x1f|"]/.test(data.aliases)) {
      throw new Error("검색 별칭은 쉼표로 구분해 200자 이내로 입력해 주세요.");
    }
    const aliases = trackNames(data.aliases.normalize("NFKC"));
    if (aliases.length > 10 || aliases.some(alias => !normalize(alias) || alias.length > 60 || /^-|[|"]/.test(alias))) {
      throw new Error("검색 별칭은 이름당 60자 이내로 최대 10개까지 입력해 주세요.");
    }
    const cleaned = uniqueNames(aliases);
    config.aliases = cleaned.join(", ").length <= 200 ? cleaned.join(", ") : cleaned.join(",");
    if (config.aliases.length > 200) throw new Error("검색 별칭은 200자 이내로 입력해 주세요.");
  }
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
  return prev.since !== next.since || (prev.until ?? "") !== (next.until ?? "") ||
    (prev.excludeChannels ?? "") !== (next.excludeChannels ?? "") || prev.query !== next.query || prev.aliases !== next.aliases || prev.exclude !== next.exclude ||
    (prev.format ?? "all") !== (next.format ?? "all") ||
    prev.stage?.tracks !== next.stage?.tracks || prev.stage?.shows.join() !== next.stage?.shows.join();
}

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export const COLLECTION_ALIAS_GROUPS = [
  ["ITZY", "있지", "잇지"], ["ILLIT", "아일릿"], ["IVE", "아이브"],
  ["aespa", "에스파"], ["LE SSERAFIM", "르세라핌"],
];

function uniqueNames(names: string[]) {
  return names.filter((item, i) => names.findIndex(other => normalize(other) === normalize(item)) === i);
}

export function suggestedAliases(name: string) {
  const key = normalize(name);
  return COLLECTION_ALIAS_GROUPS.find(group => group.some(item => normalize(item) === key))
    ?.filter(item => normalize(item) !== key).join(", ") ?? "";
}

// Replace just the name in a compound query. Other keywords remain mandatory.
function searchParts(config: CollectionConfig, name: string) {
  const aliases = trackNames(config.aliases ?? suggestedAliases(name));
  const names = uniqueNames([name, ...aliases]).filter(item => normalize(item));
  const words = config.query.trim().split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    let key = "";
    for (let j = i; j < words.length; j++) {
      key += normalize(words[j]);
      if (names.some(item => normalize(item) === key)) {
        return { names, extra: [...words.slice(0, i), ...words.slice(j + 1)] };
      }
    }
  }
  return { names, extra: words };
}

export function collectionQuery(config: CollectionConfig, name: string) {
  const { names, extra } = searchParts(config, name);
  if (names.length < 2) return config.query;
  const alternatives = names.map(item => {
    const safe = item.replace(/[|"]/g, " ").trim();
    return /\s/.test(safe) ? '"' + safe + '"' : safe;
  });
  return [alternatives.join("|"), ...extra].join(" ");
}

const HANGUL_PARTICLE_RE = /^(?:은|는|이|가|을|를|의|와|과|도|로|으로|에서|부터|까지|에게|한테|랑|이랑|야|아)$/;

export function mentions(value: string, item: string) {
  // 공백·구분 기호뿐 아니라 한글↔영문/숫자 경계에서도 토큰을 분리해 조사·밀착 표기를 함께 처리한다.
  const words = value.replace(/[ㅣ｜│]/g, " ").normalize("NFKC").toLowerCase().match(/[가-힣]+|[a-z0-9]+|[\p{L}\p{N}]+/gu) ?? [];
  const key = normalize(item);
  if (!key) return false;
  const allowParticle = /^[가-힣]{3,}$/.test(key);
  return words.some((_, start) => {
    let part = "";
    let i = start;
    while (i < words.length && part.length < key.length) part += words[i++];
    if (part === key) return true;
    return allowParticle && i === start + 1 && words[start].startsWith(key) && HANGUL_PARTICLE_RE.test(words[start].slice(key.length));
  });
}

export function excludesChannel(config: CollectionConfig, channel: string) {
  const key = channel.normalize("NFKC").trim().toLowerCase();
  return !!key && trackNames(config.excludeChannels ?? "").some(item => item.normalize("NFKC").toLowerCase() === key);
}

export function excludesTitle(config: CollectionConfig, title: string) {
  const text = normalize(title);
  return config.exclude.split(",").map(normalize).some(word => word && text.includes(word));
}

export function classify(config: CollectionConfig, title: string, description: string, name: string, verifiedStage = false) {
  const text = normalize(title);
  const body = normalize(description);
  const person = normalize(name);
  const terms = config.query.split(" ").map(normalize).filter(Boolean);
  if (excludesTitle(config, title)) return "skip";
  const { names, extra } = searchParts(config, name);
  if (names.length > 1 || verifiedStage) {
    const matched = names.filter(item => mentions(title, item));
    if (!matched.length) return !verifiedStage && names.some(item => mentions(description, item)) ? "review" : "skip";
    if (!extra.every(word => text.includes(normalize(word)))) return "review";
    if (!verifiedStage && !extra.length && (person.length < 3 || matched.every(item => normalize(item).length < 3))) return "review";
    return "auto";
  }
  if (!terms.some(word => text.includes(word) || body.includes(word))) return "skip";
  if (!person || !text.includes(person) || !terms.every(word => text.includes(word))) return "review";
  // A short, isolated name can refer to another person.
  if (person.length < 3 && terms.every(word => person.includes(word))) return "review";
  return "auto";
}
