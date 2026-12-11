"use client";

import { useState } from "react";
import Image from "next/image";
import Icon, { type IconName } from "@/components/Icon";

export default function ItemThumbnail({ src, className, icon = "film" }: {
  src?: string | null;
  className: string;
  icon?: IconName;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  return <span className={className} aria-hidden="true">
    {src && src !== failedSrc
      ? <Image key={src} src={src} alt="" fill unoptimized onError={() => setFailedSrc(src)} />
      : <Icon name={icon} size={17} />}
  </span>;
}
