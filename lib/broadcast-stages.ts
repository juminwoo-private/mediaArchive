import { youtubeRequest, type YouTubeVideo } from "./discovery";
import { musicShows, trackNames, type ShowId, type StageFilter } from "./person-collection-shared";

// Uploaded video metadata supplies immutable channel IDs. Legacy programs use
// the uploader handle returned by channels.list, never a display name.
const kbsLive = ["UCR5cyf8hncN_AaQPfmvmlgA", "UCeLPm9yH_a_QH8n6445G-Ow", "UC5BMQOsAB8hKUyHu9KI6yig"];
type Program = { pattern: RegExp } & ({ handle: string } | { channels: string[] });
const programs: Record<ShowId, Program> = {
  kbs: { handle: "kbskpop", pattern: /뮤직\s*뱅크|music\s*bank/iu },
  mbc: { handle: "mbckpop", pattern: /음악\s*중심|music\s*core/iu },
  sbs: { handle: "sbskpop", pattern: /인기\s*가요|inkigayo|\bSBS\s*\d{6}\s*방송/iu },
  mnet: { handle: "mnet", pattern: /엠카(?:운트다운)?|m\s*count\s*down/iu },
  champion: { handle: "allthekpop", pattern: /쇼\s*!?\s*챔피언|show\s*!?\s*champion/iu },
  theShow: { channels: ["UCoRXPcv8XK5fAplLbk9PTww"], pattern: /더\s*쇼|\bthe\s*show\b/iu },
  simply: { channels: ["UC_6zPf4uuteHFFctnQtEaXQ"], pattern: /심플리\s*케이팝|simply\s*k[\s-]*pop/iu },
  seasons: { channels: kbsLive, pattern: /더\s*시즌즈|\bthe\s*seasons\b/iu },
  openConcert: { channels: kbsLive, pattern: /열린\s*음악회|\bopen\s*concert\b/iu },
  musicStage: { channels: kbsLive, pattern: /가요\s*무대|\bmusic\s*stage\b|\bgayo\s*mudae\b/iu },
  space: { channels: ["UCl_tB4AqPkkxuYcJQHz6dMw"], pattern: /스페이스\s*공감|(?:ebs\s*)?space\s*(?:gong\s*gam|empathy)|\bebs\s*space\b/iu },
};

const extraClips = /원\s*테이크|\bone[\s‐‑–—-]*take\b|더\s*쇼\s*초이스|\bthe\s*show\s*choice\b|\bfan\s*pick\s*cam\b|\[세로\]|플레이리스트|공플리|토크\s*모음|\btalk\s*clip\b/iu;
const nonStage = /인기\s*가요\s*끝나면\s*매점\s*가요|후보|수상\s*소감|소감\s*발표|순위\s*발표|1\s*위\s*(?:발표|공약|소감|결과)|우승\s*소감|출근길|퇴근길|하이라이트|댄스\s*커버|커버\s*댄스|\b(?:winner|nominee|nomination|acceptance speech|dance cover|highlights?)\b|직캠|팬캠|페이스캠|풀캠|항공캠|세로캠|입덕캠|엔딩요정|원픽캠|원테이크캠|인터뷰|예고|티저|비하인드|리액션|챌린지|모음집?|메이킹|대기실|앵콜|앙코르|뮤직비디오|\b(?:(?:fan|face|full|focus|sky|one\s*take)\s*cam|interview|teaser|preview|behind|reaction|challenge|encore|making|m\/?v|music video|compilation)\b/iu;

// Program and channel alone are insufficient evidence of a performance.
export function hasPerformanceTitle(title: string) {
  const normalized = title.normalize("NFKC");
  if (programs.simply.pattern.test(normalized) && /[‘'“"][^‘’“”"']+[’'”"]/u.test(normalized)) return true;
  return /[\p{L}\p{N})\]]\s+[-–—]\s*[\p{L}\p{N}("'‘“]|본무대|컴백\s*무대|\bperformance\b/iu.test(normalized);
}

function tokens(text: string) {
  return text.replace(/[ㅣ｜│]/g, " ").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function possibleShows(filter: StageFilter, title: string) {
  const normalized = title.normalize("NFKC");
  if (nonStage.test(normalized) || extraClips.test(normalized)) return [];
  return filter.shows.filter(show => {
    if (!programs[show].pattern.test(normalized)) return false;
    if (show !== "seasons") return true;
    // Strip the host subtitle so "[더 시즌즈 - …]" alone cannot pass as artist - song.
    const performance = normalized.replace(/\[[^\]]*(?:더\s*시즌즈|the\s*seasons)[^\]]*\]/giu, "");
    return !/토크|\btalk\b|\bcam\b/iu.test(normalized) && hasPerformanceTitle(performance);
  });
}

export type BroadcastChannelTarget = {
  key: string;
  url: string;
  handle?: string;
  channelId?: string;
  shows: ShowId[];
};

export function broadcastChannelTargets(shows: readonly ShowId[]): BroadcastChannelTarget[] {
  const byKey = new Map<string, BroadcastChannelTarget>();
  for (const show of shows) {
    const program = programs[show];
    if ("handle" in program) {
      const key = `handle:${program.handle}`;
      const existing = byKey.get(key);
      if (existing) {
        if (!existing.shows.includes(show)) existing.shows.push(show);
      } else {
        byKey.set(key, {
          key,
          url: `https://www.youtube.com/@${program.handle}`,
          handle: program.handle,
          shows: [show],
        });
      }
    } else {
      for (const channelId of program.channels) {
        const key = `channel:${channelId}`;
        const existing = byKey.get(key);
        if (existing) {
          if (!existing.shows.includes(show)) existing.shows.push(show);
        } else {
          byKey.set(key, {
            key,
            url: `https://www.youtube.com/channel/${channelId}`,
            channelId,
            shows: [show],
          });
        }
      }
    }
  }
  return [...byKey.values()];
}

type PossibleStageMatch = { id: string; channelId?: string; handle?: string; shows: ShowId[]; song: string };

function findPossibleBroadcastMatches(
  filter: StageFilter,
  videos: { id: string; title: string; channelId?: string; handle?: string }[],
): PossibleStageMatch[] {
  const tracks = trackNames(filter.tracks).map(song => ({ song, key: tokens(song).join("") }))
    .filter(track => track.key).sort((a, b) => b.key.length - a.key.length);
  return videos.flatMap(({ id, title, channelId, handle }) => {
    if (!channelId && !handle) return [];
    const shows = possibleShows(filter, title);
    if (!shows.length) return [];
    if (!tracks.length) return [{ id, channelId, handle, shows, song: "" }];
    // Compare whole words so "I AM" does not match "IAMX" or an artist's name.
    const words = tokens(title);
    const track = tracks.find(({ key }) => words.some((_, start) => {
      let chunk = "";
      for (let i = start; i < words.length && chunk.length < key.length; i++) chunk += words[i];
      return chunk === key;
    }));
    return track ? [{ id, channelId, handle, shows, song: track.song }] : [];
  });
}

function resolveBroadcastMatches(possible: PossibleStageMatch[], handles: Map<string, string>): Map<string, string> {
  const found = new Map<string, string>();
  for (const row of possible) {
    const rowHandle = row.handle?.replace(/^@/, "").toLowerCase() ?? (row.channelId ? handles.get(row.channelId) : undefined);
    const program = row.shows.find(show => {
      const entry = programs[show];
      return "channels" in entry
        ? Boolean(row.channelId && entry.channels.includes(row.channelId))
        : Boolean(rowHandle && entry.handle === rowHandle);
    });
    if (program) found.set(row.id, row.song ? musicShows[program] + " · " + row.song : musicShows[program]);
  }
  return found;
}

export function matchBroadcastsOffline(
  filter: StageFilter,
  videos: { id: string; title: string; channelId?: string; handle?: string }[],
): Map<string, string> {
  const possible = findPossibleBroadcastMatches(filter, videos);
  if (!possible.length) return new Map();
  return resolveBroadcastMatches(possible, new Map());
}

export async function matchBroadcasts(filter: StageFilter, videos: YouTubeVideo[]) {
  const possible = findPossibleBroadcastMatches(
    filter,
    videos.map(v => ({ id: v.id, title: v.snippet.title, channelId: v.snippet.channelId })),
  );
  if (!possible.length) return new Map<string, string>();
  const ids = new Set(
    possible
      .filter(row => row.channelId && row.shows.some(show => "handle" in programs[show]))
      .map(row => row.channelId!),
  );
  const handles = new Map<string, string>();
  if (ids.size) {
    const channels = await youtubeRequest<{ items?: { id: string; snippet: { customUrl?: string } }[] }>("channels", {
      part: "snippet", id: [...ids].join(","), maxResults: "50",
    });
    for (const channel of channels.items ?? []) {
      const handle = channel.snippet.customUrl;
      if (handle) handles.set(channel.id, handle.replace(/^@/, "").toLowerCase());
    }
  }
  return resolveBroadcastMatches(possible, handles);
}
