import { youtubeRequest, type YouTubeVideo } from "./discovery";
import { musicShows, trackNames, type ShowId, type StageFilter } from "./person-collection-shared";

// Check the uploader's handle from the channel resource, not the display name or description.
const programs: Record<ShowId, { handle: string; pattern: RegExp }> = {
  kbs: { handle: "kbskpop", pattern: /뮤직\s*뱅크|music\s*bank/iu },
  mbc: { handle: "mbckpop", pattern: /음악\s*중심|music\s*core/iu },
  sbs: { handle: "sbskpop", pattern: /인기\s*가요|inkigayo|\bSBS\s*\d{6}\s*방송/iu },
  mnet: { handle: "mnet", pattern: /엠카(?:운트다운)?|m\s*count\s*down/iu },
  champion: { handle: "allthekpop", pattern: /쇼\s*!?\s*챔피언|show\s*!?\s*champion/iu },
};

const nonStage = /인기\s*가요\s*끝나면\s*매점\s*가요|후보|수상\s*소감|소감\s*발표|순위\s*발표|1\s*위\s*(?:발표|공약|소감|결과)|우승\s*소감|출근길|퇴근길|하이라이트|댄스\s*커버|커버\s*댄스|\b(?:winner|nominee|nomination|acceptance speech|dance cover|highlights?)\b|직캠|팬캠|페이스캠|풀캠|항공캠|세로캠|입덕캠|엔딩요정|원테이크캠|인터뷰|예고|티저|비하인드|리액션|챌린지|모음집?|메이킹|대기실|앵콜|앙코르|뮤직비디오|\b(?:(?:fan|face|full|focus|sky|one\s*take)\s*cam|interview|teaser|preview|behind|reaction|challenge|encore|making|m\/?v|music video|compilation)\b/iu;

// Program and channel alone are insufficient evidence of a performance.
export function hasPerformanceTitle(title: string) {
  return /[\p{L}\p{N})\]]\s+[-–—]\s*[\p{L}\p{N}("'‘“]|본무대|컴백\s*무대|\bperformance\b/iu.test(title);
}

function tokens(text: string) {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function possibleShows(filter: StageFilter, title: string) {
  return nonStage.test(title) ? [] : filter.shows.filter(show => programs[show].pattern.test(title));
}

export async function matchBroadcasts(filter: StageFilter, videos: YouTubeVideo[]) {
  const found = new Map<string, string>();
  const tracks = trackNames(filter.tracks).map(song => ({ song, key: tokens(song).join("") }))
    .filter(track => track.key).sort((a, b) => b.key.length - a.key.length);
  const possible = videos.flatMap(({ id, snippet: { channelId, title } }) => {
    if (!channelId) return [];
    const shows = possibleShows(filter, title);
    if (!shows.length) return [];
    if (!tracks.length) return [{ id, channelId, shows, song: "" }];
    // Compare whole words so "I AM" does not match "IAMX" or an artist's name.
    const words = tokens(title);
    const track = tracks.find(({ key }) => words.some((_, start) => {
      let chunk = "";
      for (let i = start; i < words.length && chunk.length < key.length; i++) chunk += words[i];
      return chunk === key;
    }));
    return track ? [{ id, channelId, shows, song: track.song }] : [];
  });
  if (!possible.length) return found;
  const channels = await youtubeRequest<{ items: { id: string; snippet: { customUrl?: string } }[] }>("channels", {
    part: "snippet", id: [...new Set(possible.map(row => row.channelId))].join(","), maxResults: "50",
  });
  const handles = new Map(channels.items.map(channel => [
    channel.id, channel.snippet.customUrl?.replace(/^@/, "").toLowerCase(),
  ]));
  for (const row of possible) {
    const program = row.shows.find(show => programs[show].handle === handles.get(row.channelId));
    if (program) found.set(row.id, row.song ? musicShows[program] + " · " + row.song : musicShows[program]);
  }
  return found;
}
