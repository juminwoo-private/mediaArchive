"use client";

import { useEffect, useState } from "react";

export default function HomeArtwork() {
  const [pending, setPending] = useState(true);

  useEffect(() => {
    const reveal = () => setPending(false);
    const timeout = window.setTimeout(reveal, 1000);
    const idle = window.requestIdleCallback?.(reveal);

    return () => {
      window.clearTimeout(timeout);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
  }, []);

  return pending ? <span hidden data-home-artwork-pending="" /> : null;
}
