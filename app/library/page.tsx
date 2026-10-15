import type { Metadata } from "next";
import LibraryPage from "@/components/LibraryPage";
import type { SearchParamsRecord } from "@/lib/media-filter";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "영상 보관함" };

export default function Library({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  return <LibraryPage searchParams={searchParams} mode="library" />;
}
