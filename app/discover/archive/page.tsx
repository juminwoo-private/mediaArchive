import type { Metadata } from "next";
import LibraryPage from "@/components/LibraryPage";
import type { SearchParamsRecord } from "@/lib/media-filter";

export const metadata: Metadata = { title: "보관함 탐색" };
export const dynamic = "force-dynamic";

export default function ArchiveBrowsePage({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  return <LibraryPage searchParams={searchParams} browseArchive />;
}
