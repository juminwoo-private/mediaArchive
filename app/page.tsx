import LibraryPage from "@/components/LibraryPage";
import HomeArtwork from "@/components/HomeArtwork";
import type { SearchParamsRecord } from "@/lib/media-filter";

export const dynamic = "force-dynamic";

export default function Home({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  return <>
    <HomeArtwork />
    <LibraryPage searchParams={searchParams} />
  </>;
}
