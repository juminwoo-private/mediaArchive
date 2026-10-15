"use client";

import { useEffect } from "react";
import { countView } from "@/lib/count-view";

export default function ViewCounter({ mediaId }: { mediaId: string }) {
  useEffect(() => countView(mediaId), [mediaId]);

  return null;
}
