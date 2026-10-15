import LibraryPage from "@/components/LibraryPage";
import type { SearchParamsRecord } from "@/lib/media-filter";

export const dynamic = "force-dynamic";

export default function Home({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  return <LibraryPage searchParams={searchParams} />;
}
