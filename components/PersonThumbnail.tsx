"use client";

import { useState } from "react";
import PersonAvatar from "@/components/PersonAvatar";

export default function PersonThumbnail({ person, className }: {
  person: { name: string; photo?: string | null; thumbnail?: string | null };
  className?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = [person.photo, person.thumbnail].find(url => url && !failed.includes(url));
  return <PersonAvatar person={{ name: person.name }} className={className} fallbackSrc={src}
    onImageError={() => { if (src) setFailed(previous => [...previous, src]); }} />;
}
