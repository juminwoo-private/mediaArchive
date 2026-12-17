"use client";

import { usePathname } from "next/navigation";
import LibrarySkeleton from "@/components/LibrarySkeleton";

export default function Loading() {
  const pathname = usePathname();
  return <LibrarySkeleton home compactHome={pathname === "/"} />;
}
