import type { ReactNode } from "react";
import DiscoverTabs from "@/components/DiscoverTabs";

export default function DiscoverLayout({ children }: { children: ReactNode }) {
  return <>
    <DiscoverTabs />
    {children}
  </>;
}
