import { z } from "zod";
import {
  DEFAULT_SORT,
  EMPTY_FILTER,
  RESOLUTION_FILTERS,
  SOURCE_FILTERS,
  SORT_OPTIONS,
  WATCH_STATES,
  type LibraryFilter,
  type ResolutionFilter,
  type SortValue,
  type SourceFilter,
  type WatchState,
} from "../media-filter";
import type { CuratorEngine, CuratorMode } from "./schema";

export interface ParsedCurationIntent {
  mode: CuratorMode;
  filter: LibraryFilter;
  summary: string;
  engine: CuratorEngine;
  wantsPlaylistDraft: boolean;
  suggestedPlaylistName: string;
}

export interface IntentParserOptions {
  knownPersons: string[];
  knownTags: string[];
  baseFilter?: Partial<LibraryFilter>;
  allowGemini?: boolean;
}

const VALID_SORTS = new Set<string>(SORT_OPTIONS.map(o => o.value));
const VALID_WATCHED = new Set<string>(WATCH_STATES.map(o => o.value));
const VALID_RES = new Set<string>(RESOLUTION_FILTERS.map(o => o.value));
const VALID_SOURCE = new Set<string>(SOURCE_FILTERS.map(o => o.value));

const GeminiIntentSchema = z.object({
  mode: z.enum(["media", "lookbook"]).nullish(),
  person: z.string().nullish(),
  tag: z.string().nullish(),
  q: z.string().nullish(),
  sort: z.string().nullish(),
  fav: z.boolean().nullish(),
  watched: z.string().nullish(),
  res: z.string().nullish(),
  source: z.string().nullish(),
  days: z.number().finite().min(0).max(3650).nullish(),
  wantsPlaylistDraft: z.boolean().nullish(),
  suggestedPlaylistName: z.string().nullish(),
  summary: z.string().nullish(),
});

const GEMINI_TIMEOUT_MS = 7000;
const KOREAN_BOUNDARY_AFTER = "(?=$|[\\s,./!?)\"'\\]]|[은는이가을를의로만도랑와과에])";
const STANDALONE_FILLERS = new Set([
  "아직", "영상", "영상들", "동영상", "클립", "무대", "무대들", "것", "것들", "것만",
  "위주로", "기준으로", "중에서", "중", "만으로", "관련", "관련된", "연결된",
  "묶어서", "묶어", "같이", "함께", "한번", "좀", "해줘", "줘", "줄래", "주세요",
  "보여줘", "보여줄래", "보여주세요", "찾아줘", "찾아줄래", "골라줘", "모아줘",
  "추천해줘", "알려줘", "정렬해줘", "틀어줘",
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findExactNormalized(candidates: string[], rawValue?: string | null): string {
  if (!rawValue) return "";
  const target = rawValue.normalize("NFC").trim().toLowerCase();
  return candidates.find(c => c.normalize("NFC").trim().toLowerCase() === target) ?? "";
}

function matchKnownInPrompt(textNfc: string, candidates: string[]): { matched: string; nextText: string } {
  const sorted = [...candidates]
    .map(name => name.normalize("NFC").trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  // 토큰 경계 또는 한국어 조사가 이어지는 경우를 우선 매칭해 '안'(1글자) 등이 문장 중간을 훼손하지 않게 한다
  for (const candidate of sorted) {
    const pattern = candidate.length <= 2
      ? new RegExp(`(^|\\s)${escapeRegExp(candidate)}${KOREAN_BOUNDARY_AFTER}`, "iu")
      : new RegExp(`(^|\\s|#)${escapeRegExp(candidate)}${KOREAN_BOUNDARY_AFTER}`, "iu");
    if (pattern.test(textNfc)) {
      const nextText = textNfc.replace(
        new RegExp(`(^|\\s)${escapeRegExp(candidate)}(?:이|가|은|는|의|랑|와|과|만)?(?=$|\\s|[,./!?])`, "giu"),
        " ",
      );
      return { matched: candidate, nextText };
    }
  }

  for (const candidate of sorted) {
    if (candidate.length <= 2) continue;
    if (textNfc.toLowerCase().includes(candidate.toLowerCase())) {
      const nextText = textNfc.replace(new RegExp(escapeRegExp(candidate), "giu"), " ");
      return { matched: candidate, nextText };
    }
  }

  return { matched: "", nextText: textNfc };
}

/** 필터 조건과 원문을 바탕으로 일관된 추천 재생목록 이름을 만든다. */
export function buildSuggestedPlaylistName(filter: LibraryFilter, fallbackPrompt = "", mode: CuratorMode = "media"): string {
  const parts: string[] = [];
  if (mode === "lookbook") parts.push("무대 룩북");
  if (filter.person) parts.push(filter.person);
  if (filter.tag) parts.push(`#${filter.tag}`);
  if (filter.fav) parts.push("즐겨찾기");
  if (filter.watched === "unwatched") parts.push("안 본 영상");
  else if (filter.watched === "watching") parts.push("보는 중인 영상");
  else if (filter.watched === "watched") parts.push("다 본 영상");
  if (filter.res === "uhd") parts.push("4K");
  else if (filter.res === "qhd") parts.push("1440p");
  else if (filter.res === "fhd") parts.push("1080p");
  else if (filter.res === "sd") parts.push("720p 이하");
  if (filter.source === "link") parts.push("링크");
  else if (filter.source === "local") parts.push("소장");
  if (filter.days) parts.push(`최근 ${filter.days}일`);
  if (filter.q && parts.length < 2) parts.push(filter.q);
  if (filter.sort === "viewCount_desc" && !parts.some(p => p.includes("인기"))) {
    parts.push("인기 모음");
  }
  if (parts.length > 0) return parts.join(" · ").slice(0, 60);
  const cleaned = fallbackPrompt.trim().replace(/\s+/g, " ");
  return (cleaned ? `${cleaned.slice(0, 48)} 모음` : "AI 큐레이션 모음").slice(0, 60);
}

/** 요약 문장을 조건 기준으로 일관되게 생성한다. */
export function buildSummaryText(filter: LibraryFilter, engine: CuratorEngine, mode: CuratorMode = "media"): string {
  const clauses: string[] = [];
  if (mode === "lookbook") clauses.push("무대 룩북 · 관련 영상 묶음");
  if (filter.person) clauses.push(`${filter.person}`);
  if (filter.tag) clauses.push(`#${filter.tag}`);
  if (filter.days) clauses.push(`최근 ${filter.days}일 추가`);
  if (filter.fav) clauses.push("즐겨찾기");
  if (filter.watched === "unwatched") clauses.push("안 본 영상");
  else if (filter.watched === "watching") clauses.push("보는 중인 영상");
  else if (filter.watched === "watched") clauses.push("다 본 영상");
  if (filter.res) {
    const label = RESOLUTION_FILTERS.find(r => r.value === filter.res)?.label;
    if (label) clauses.push(label);
  }
  if (filter.source) {
    const label = SOURCE_FILTERS.find(s => s.value === filter.source)?.label;
    if (label) clauses.push(label);
  }
  if (filter.q) clauses.push(`검색어 "${filter.q}"`);
  const prefix = engine === "gemini" ? "Gemini 분석" : "규칙 분석";
  if (mode === "lookbook") {
    return `${prefix}: ${clauses.join(" · ")}으로 구성했습니다.`;
  }
  const sortLabel = SORT_OPTIONS.find(s => s.value === filter.sort)?.label ?? "최근 추가순";
  const scope = clauses.length > 0 ? clauses.join(" · ") : "전체 보관함";
  return `${prefix}: ${scope} 기준으로 ${sortLabel}으로 골랐습니다.`;
}

function mergeBaseFilter(parsed: LibraryFilter, base?: Partial<LibraryFilter>): LibraryFilter {
  if (!base) return parsed;
  return {
    ...parsed,
    ...base,
    sort: base.sort && VALID_SORTS.has(base.sort) ? base.sort : parsed.sort,
    watched: base.watched !== undefined && (base.watched === "" || VALID_WATCHED.has(base.watched)) ? base.watched : parsed.watched,
    res: base.res !== undefined && (base.res === "" || VALID_RES.has(base.res)) ? base.res : parsed.res,
    source: base.source !== undefined && (base.source === "" || VALID_SOURCE.has(base.source)) ? base.source : parsed.source,
  };
}

function cleanResidualQuery(remaining: string): string {
  const withoutVerbs = remaining
    .replace(/[?!.,~]+/g, " ")
    .replace(/(?:보여|찾아|골라|모아|알려|만들어|틀어)\s*(?:줘|줄래|주세요|줄\s*수\s*있어?)/g, " ")
    .replace(/(?:추천|정렬|묶어)\s*(?:해?\s*(?:줘|줄래|주세요)|서)?/g, " ")
    .replace(/(?:관련\s*된?|연결\s*된?|위주로|기준으로|중에서|한\s*번)\s*/g, " ");

  const tokens = withoutVerbs.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];

  for (const rawToken of tokens) {
    if (STANDALONE_FILLERS.has(rawToken)) continue;
    // 단어 내부('로제', '멜로디')가 아니라 토큰 맨 끝의 조사/어미만 제거한다
    let token = rawToken.replace(/(들?(?:으로|에서|이랑|랑|과|와|을|를|은|는|이|가|만))$/u, (match, _grp, offset) => (offset > 0 ? "" : match));
    if (!token || STANDALONE_FILLERS.has(token)) continue;
    if (/(?:[은는이가을를의로만들과와])$/.test(token) && STANDALONE_FILLERS.has(token.slice(0, -1))) {
      continue;
    }
    token = token.replace(/(영상들|영상|것들|것만)$/u, (match, _grp, offset) => (offset > 0 ? "" : match));
    if (token && !STANDALONE_FILLERS.has(token)) kept.push(token);
  }

  return kept.join(" ").trim();
}

/** Gemini 키가 없거나 실패할 때 사용하는 한국어 규칙 기반 큐레이션 의도 파서 */
export function parseLocalCurationIntent(prompt: string, options: IntentParserOptions): ParsedCurationIntent {
  const raw = prompt.normalize("NFC").trim();
  let remaining = raw;

  let mode: CuratorMode = "media";
  const lookbookRegex = /(무대\s*룩북|룩북|착장|코디|의상|아웃핏|outfit)(?:이랑|랑|과|와|을|를|은|는|이|가|의|만|들)?/giu;
  if (lookbookRegex.test(remaining)) {
    mode = "lookbook";
    remaining = remaining.replace(new RegExp(lookbookRegex.source, "giu"), " ");
  }

  // `#태그` 명시 표기를 먼저 추출해 인물 매칭과 겹치지 않게 한다
  let tag = "";
  const hashMatch = remaining.match(/#([^\s#]+)/u);
  if (hashMatch) {
    tag = findExactNormalized(options.knownTags, hashMatch[1]);
    if (tag) remaining = remaining.replace(hashMatch[0], " ");
  }

  // "아직 안 본" 등이 1글자 인물명에 잘리지 않도록 시청 상태를 먼저 검사
  let watched: WatchState | "" = "";
  if (/(아직\s*안\s*본|안\s*본|미시청|보지\s*않은)/.test(remaining)) {
    watched = "unwatched";
    remaining = remaining.replace(/(아직\s*안\s*본|안\s*본|미시청|보지\s*않은)\s*(영상)?/g, " ");
  } else if (/(보는\s*중|이어\s*보[기던는]?|시청\s*중)/.test(remaining)) {
    watched = "watching";
    remaining = remaining.replace(/(보는\s*중|이어\s*보[기던는]?|시청\s*중)\s*(영상)?/g, " ");
  } else if (/(다\s*본|완주한|이미\s*본)/.test(remaining)) {
    watched = "watched";
    remaining = remaining.replace(/(다\s*본|완주한|이미\s*본)\s*(영상)?/g, " ");
  }

  const personMatch = matchKnownInPrompt(remaining, options.knownPersons);
  const person = personMatch.matched;
  remaining = personMatch.nextText;

  if (!tag) {
    const tagMatch = matchKnownInPrompt(remaining, options.knownTags);
    tag = tagMatch.matched;
    remaining = tagMatch.nextText;
  }

  let fav = false;
  if (/(즐겨찾기|즐찾|하트|좋아요|최애)/.test(remaining)) {
    fav = true;
    remaining = remaining.replace(/(즐겨찾기|즐찾|하트|좋아요|최애)(?:만|으로|들)?/g, " ");
  }

  let sort: SortValue = DEFAULT_SORT;
  if (/(인기\s*있는|인기순|조회수(?:\s*높은\s*순|\s*높은|\s*순)?|많이\s*본|베스트)/iu.test(remaining)) {
    sort = "viewCount_desc";
    remaining = remaining
      .replace(/(인기\s*있는|인기순|조회수(?:\s*높은\s*순|\s*높은|\s*순)?|많이\s*본|베스트)(?:으로|로)?/giu, " ")
      .replace(/(^|\s)(인기|탑|top)(?:으로|로|만)?(?=$|\s)/giu, "$1 ");
  } else if (/(?:^|\s)(인기|탑|top)(?=$|\s|[으로로만])/iu.test(remaining)) {
    sort = "viewCount_desc";
    remaining = remaining.replace(/(^|\s)(인기|탑|top)(?:으로|로|만)?(?=$|\s)/giu, "$1 ");
  } else if (/(촬영일|무대\s*날짜|최근\s*무대)/.test(remaining)) {
    sort = "recordedAt_desc";
    remaining = remaining.replace(/(촬영일\s*순?|무대\s*날짜\s*순?|최근\s*무대)(?:으로|로)?/g, " ");
  } else if (/(오래된\s*무대|옛날\s*무대|예전\s*무대)/.test(remaining)) {
    sort = "recordedAt_asc";
    remaining = remaining.replace(/(오래된\s*무대|옛날\s*무대|예전\s*무대)(?:으로|로)?/g, " ");
  } else if (/(오래된\s*순|예전\s*추가)/.test(remaining)) {
    sort = "createdAt_asc";
    remaining = remaining.replace(/(오래된\s*순|예전\s*추가)(?:으로|로)?/g, " ");
  } else if (/(긴\s*영상|길이\s*긴|풀캠\s*긴)/.test(remaining)) {
    sort = "durationSec_desc";
    remaining = remaining.replace(/(긴\s*영상|길이\s*긴|풀캠\s*긴)/g, " ");
  } else if (/(짧은\s*영상|길이\s*짧은)/.test(remaining)) {
    sort = "durationSec_asc";
    remaining = remaining.replace(/(짧은\s*영상|길이\s*짧은)/g, " ");
  } else if (/(고화질\s*순|해상도\s*순|화질\s*좋은)/.test(remaining)) {
    sort = "height_desc";
    remaining = remaining.replace(/(고화질\s*순|해상도\s*순|화질\s*좋은)(?:으로|로)?/g, " ");
  } else if (/(최신순|최근\s*추가|방금\s*올린|최신)/.test(remaining)) {
    sort = "createdAt_desc";
    remaining = remaining.replace(/(최신순|최근\s*추가|방금\s*올린|최신)(?:으로|로)?/g, " ");
  }

  let res: ResolutionFilter | "" = "";
  const uhdRegex = /(?:^|\s)(?:4k|uhd|2160p?)(?:\s*(?:이상|화질))?(?:으로|로|만)?(?=$|\s)/iu;
  const qhdRegex = /(?:^|\s)(?:qhd|1440p?)(?:\s*화질)?(?:으로|로|만)?(?=$|\s)/iu;
  const fhdRegex = /(?:^|\s)(?:fhd|1080p?)(?:\s*화질)?(?:으로|로|만)?(?=$|\s)/iu;
  const sdRegex = /(?:^|\s)(?:720p?\s*이하?|sd\s*화질)(?:으로|로|만)?(?=$|\s)/iu;

  if (uhdRegex.test(remaining)) {
    res = "uhd";
    remaining = remaining.replace(new RegExp(uhdRegex.source, "giu"), " ");
  } else if (qhdRegex.test(remaining)) {
    res = "qhd";
    remaining = remaining.replace(new RegExp(qhdRegex.source, "giu"), " ");
  } else if (fhdRegex.test(remaining)) {
    res = "fhd";
    remaining = remaining.replace(new RegExp(fhdRegex.source, "giu"), " ");
  } else if (sdRegex.test(remaining)) {
    res = "sd";
    remaining = remaining.replace(new RegExp(sdRegex.source, "giu"), " ");
  }

  if (/(?:^|\s)고화질(?:으로|로|만)?(?=$|\s)/.test(remaining)) {
    if (!res && sort === DEFAULT_SORT) sort = "height_desc";
    remaining = remaining.replace(/(?:^|\s)고화질(?:으로|로|만)?(?=$|\s)/g, " ");
  }

  let source: SourceFilter | "" = "";
  if (/(링크\s*전용|링크만|외부\s*링크|유튜브\s*링크)/.test(remaining)) {
    source = "link";
    remaining = remaining.replace(/(링크\s*전용|링크만|외부\s*링크|유튜브\s*링크)(?:으로|로)?/g, " ");
  } else if (/(소장\s*파일|소장한|로컬\s*파일|다운로드한)/.test(remaining)) {
    source = "local";
    remaining = remaining.replace(/(소장\s*파일|소장한|로컬\s*파일|다운로드한)/g, " ");
  }

  let days: number | undefined;
  const daysMatch = remaining.match(/최근\s*(\d+)\s*일(?:간|치)?/);
  if (daysMatch) {
    days = Math.min(3650, Math.max(1, Number(daysMatch[1])));
    remaining = remaining.replace(daysMatch[0], " ");
  } else if (/(이번\s*주|일주일|7일간)/.test(remaining)) {
    days = 7;
    remaining = remaining.replace(/(이번\s*주|일주일|7일간)/g, " ");
  } else if (/(이번\s*달|한\s*달|30일간)/.test(remaining)) {
    days = 30;
    remaining = remaining.replace(/(이번\s*달|한\s*달|30일간)/g, " ");
  } else if (/(오늘|당일)/.test(remaining)) {
    days = 1;
    remaining = remaining.replace(/(오늘|당일)/g, " ");
  } else if (/(올해|최근\s*1년)/.test(remaining)) {
    days = 365;
    remaining = remaining.replace(/(올해|최근\s*1년)/g, " ");
  }

  const wantsPlaylistDraft = /(플레이리스트|플리|재생목록|모음집|담아서\s*만들|만들어)/.test(remaining);
  if (wantsPlaylistDraft) {
    remaining = remaining.replace(/(플레이리스트|플리|재생목록|모음집|담아서\s*만들|만들어\s*줘?|만들어)(?:로|으로)?/g, " ");
  }

  const q = cleanResidualQuery(remaining);

  const filter = mergeBaseFilter(
    {
      ...EMPTY_FILTER,
      ...(days ? { days } : {}),
      person,
      tag,
      sort,
      fav,
      watched,
      res,
      source,
      q,
    },
    options.baseFilter,
  );

  return {
    mode,
    filter,
    summary: buildSummaryText(filter, "local", mode),
    engine: "local",
    wantsPlaylistDraft,
    suggestedPlaylistName: buildSuggestedPlaylistName(filter, raw, mode),
  };
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/** Gemini 응답이 있으면 우선 사용하고, 키 미설정·오류 시 로컬 규칙 파서로 폴백한다. */
export async function parseCurationIntent(prompt: string, options: IntentParserOptions): Promise<ParsedCurationIntent> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const trimmed = prompt.trim();
  if (options.allowGemini === false || !apiKey || !trimmed) {
    return parseLocalCurationIntent(prompt, options);
  }

  const model = process.env.GEMINI_SUMMARY_MODEL?.trim() || "gemini-2.5-flash";
  const personsHint = options.knownPersons.slice(0, 60);
  const tagsHint = options.knownTags.slice(0, 60);

  const systemPrompt = [
    "You convert a Korean media-archive user request into a JSON filter intent.",
    'Set `mode` to "lookbook" when the user asks about stage lookbooks, outfits, styling, or pairing lookbooks with related videos; otherwise set `mode` to "media".',
    "Only use person/tag names that appear verbatim in the provided lists; otherwise leave them empty and put search keywords into `q` (excluding generic words like 룩북/착장/영상/관련/묶어서).",
    `Allowed persons: ${JSON.stringify(personsHint)}`,
    `Allowed tags: ${JSON.stringify(tagsHint)}`,
    `Allowed sort: ${JSON.stringify(SORT_OPTIONS.map(o => o.value))}`,
    `Allowed watched: ${JSON.stringify(WATCH_STATES.map(o => o.value))}`,
    `Allowed res: ${JSON.stringify(RESOLUTION_FILTERS.map(o => o.value))}`,
    `Allowed source: ${JSON.stringify(SOURCE_FILTERS.map(o => o.value))}`,
    'Return ONLY JSON with optional keys: mode ("media"|"lookbook"), person, tag, q, sort, fav (boolean), watched, res, source, days (integer), wantsPlaylistDraft (boolean), suggestedPlaylistName (string <= 50 chars), summary (1 short Korean sentence).',
  ].join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${systemPrompt}\n\nUser prompt: ${trimmed}` }],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      return parseLocalCurationIntent(prompt, options);
    }

    const payload = await response.json() as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const rawJson = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) return parseLocalCurationIntent(prompt, options);

    const parsed = GeminiIntentSchema.safeParse(JSON.parse(stripJsonCodeFence(rawJson)));
    if (!parsed.success) return parseLocalCurationIntent(prompt, options);

    const data = parsed.data;
    const mode: CuratorMode = data.mode ?? (/무대\s*룩북|룩북|착장|코디|의상/i.test(trimmed) ? "lookbook" : "media");
    const person = findExactNormalized(options.knownPersons, data.person);
    const tag = findExactNormalized(options.knownTags, data.tag);
    const sort: SortValue = data.sort && VALID_SORTS.has(data.sort) ? (data.sort as SortValue) : DEFAULT_SORT;
    const watched: WatchState | "" = data.watched && VALID_WATCHED.has(data.watched) ? (data.watched as WatchState) : "";
    const res: ResolutionFilter | "" = data.res && VALID_RES.has(data.res) ? (data.res as ResolutionFilter) : "";
    const source: SourceFilter | "" = data.source && VALID_SOURCE.has(data.source) ? (data.source as SourceFilter) : "";
    const days = data.days && data.days > 0 ? Math.min(3650, Math.floor(data.days)) : undefined;

    const filter = mergeBaseFilter(
      {
        ...EMPTY_FILTER,
        ...(days ? { days } : {}),
        person,
        tag,
        q: cleanResidualQuery(data.q ?? ""),
        sort,
        fav: Boolean(data.fav),
        watched,
        res,
        source,
      },
      options.baseFilter,
    );

    const summary = data.summary?.trim() || buildSummaryText(filter, "gemini", mode);
    return {
      mode,
      filter,
      summary,
      engine: "gemini",
      wantsPlaylistDraft: Boolean(data.wantsPlaylistDraft),
      suggestedPlaylistName: (data.suggestedPlaylistName?.trim() || buildSuggestedPlaylistName(filter, trimmed, mode)).slice(0, 60),
    };
  } catch {
    return parseLocalCurationIntent(prompt, options);
  } finally {
    clearTimeout(timer);
  }
}
