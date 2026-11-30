import { featuredMusic } from "./featured-caption";

type CatalogRow = {
  wrapperType?: string; kind?: string; artistId?: number; artistName?: string;
  collectionId?: number; collectionName?: string; artworkUrl100?: string; releaseDate?: string;
  trackCount?: number; trackId?: number; trackName?: string; discNumber?: number; trackNumber?: number;
};

async function catalog(path: "search" | "lookup", params: Record<string, string>, country = "KR"): Promise<CatalogRow[]> {
  const query = new URLSearchParams({ country, lang: "ko_kr", ...params });
  const response = await fetch(`https://itunes.apple.com/${path}?${query}`, {
    next: { revalidate: 86400 }, signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error("catalog unavailable");
  const data = await response.json();
  if (!Array.isArray(data.results)) throw new Error("invalid catalog response");
  return data.results;
}

export async function findArtists(name: string) {
  const rows = await catalog("search", { term: name, entity: "musicArtist", limit: "12" });
  return rows.flatMap(row => row.artistId && row.artistName ? [{ id: row.artistId, name: row.artistName }] : []);
}

export async function artistAlbums(id: number) {
  const rows = await catalog("lookup", { id: String(id), entity: "album", limit: "200" });
  return rows.flatMap(row => {
    if (row.wrapperType !== "collection" || !row.collectionId || !row.collectionName) return [];
    return [{ id: row.collectionId, name: row.collectionName, date: row.releaseDate?.slice(0, 10) || "",
      cover: albumCover(row.artworkUrl100), count: row.trackCount ?? 0 }];
  }).sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

function albumCover(value?: string): string | undefined {
  if (typeof value !== "string" || !/^https:\/\/is[1-5]-ssl\.mzstatic\.com\/image\/thumb\/[^?#]+$/.test(value)) return;
  return value.replace(/100x100bb(?=\.)/, "300x300bb");
}

export async function albumTracks(id: number, count: number) {
  const getTracks = async (country: string) => {
    const rows = await catalog("lookup", { id: String(id), entity: "song", limit: "200" }, country);
    return rows.flatMap(row => row.collectionId === id && row.kind === "song" && row.trackId && row.trackName
      ? [{ id: row.trackId, name: row.trackName, disc: row.discNumber ?? 1, number: row.trackNumber ?? 0 }] : []);
  };
  let tracks = await getTracks("KR");
  // 한국 스토어에서는 앨범 정보만 반환하는 음반이 있다. 같은 발매 ID의 트랙만 보완한다.
  if (!tracks.length || tracks.length < count) {
    try {
      const other = await getTracks("US");
      const occupied = new Set(tracks.map(t => `${t.disc}-${t.number}`));
      tracks = tracks.concat(other.filter(t => !occupied.has(`${t.disc}-${t.number}`)));
    } catch (error) { if (!tracks.length) throw error; }
  }
  return tracks.sort((a, b) => a.disc - b.disc || a.number - b.number);
}

export function nameKey(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

export async function loadDiscography(search: string, artistId?: string | string[], albumId?: string | string[]) {
  const artists = await findArtists(search);
  const exact = artists.filter(a => nameKey(a.name) === nameKey(search));
  const selected = artists.find(a => String(a.id) === artistId);
  const artist = selected ?? (!artistId && (exact.length === 1 ? exact[0] : artists.length === 1 ? artists[0] : undefined));
  if (!artist) return { view: "artists", artists } as const;
  const releases = await artistAlbums(artist.id);
  const album = releases.find(a => String(a.id) === albumId);
  if (!album) return { view: "albums", artist, releases } as const;
  const tracks = await albumTracks(album.id, album.count);
  return { view: "tracks", artist, album, tracks } as const;
}

function songKeys(title: string) {
  const key = nameKey(title);
  const bilingual = key.match(/^(.+?)\s*\(([^()]+)\)$/u);
  // 두 언어로 병기된 제목만 별칭으로 쓴다. 리믹스·다른 언어 버전은 각각 다른 트랙이다.
  if (bilingual && /[가-힣]/u.test(bilingual[1]) && /^[a-z][a-z\s'!?-]*$/iu.test(bilingual[2])
    && !/\b(?:ver|version|remix|mix|live|edit|instrumental)\b/i.test(bilingual[2])) {
    return [key, bilingual[1].trim(), bilingual[2].trim()];
  }
  return [key];
}

export function videoSongKeys(title: string, memo?: string | null) {
  const music = featuredMusic(title.replace(/[‘’]/g, "'"), memo);
  return songKeys(music.song || title);
}

export function trackMatches(track: string, keys: readonly string[]) {
  return songKeys(track).some(key => keys.includes(key));
}
