import Image, { type ImageProps } from "next/image";
import { responsiveThumbnailUrl, THUMBNAIL_WIDTHS } from "@/lib/thumbnail-width";

type Props = Pick<ImageProps, "alt" | "className" | "sizes" | "decoding" | "loading" | "fetchPriority" | "priority" | "onLoad" | "onError"> & { src: string; densityVariants?: boolean };

export default function ResponsiveThumbnail({ src, alt, priority, loading, sizes, densityVariants, ...props }: Props) {
  const fallback = responsiveThumbnailUrl(src, 640);
  if (!fallback) return <Image {...props} src={src} alt={alt} fill unoptimized priority={priority} loading={loading} sizes={sizes} />;

  const byDensity = (base: number) => [1, 2, 3].map(density => `${responsiveThumbnailUrl(src, base * density, density)} ${density}x`).join(", ");
  const srcSet = densityVariants ? byDensity(320) : THUMBNAIL_WIDTHS.map(width => `${responsiveThumbnailUrl(src, width)} ${width}w`).join(", ");
  // Use a same-origin srcset so requests retain the user's authentication cookies.
  // eslint-disable-next-line @next/next/no-img-element
  const image = <img {...props} alt={alt} srcSet={srcSet} sizes={densityVariants ? undefined : sizes} src={densityVariants ? responsiveThumbnailUrl(src, 320, 1)! : fallback} loading={priority ? "eager" : loading ?? "lazy"}
    style={{ position: "absolute", width: "100%", height: "100%", inset: 0, color: "transparent" }} />;
  return densityVariants ? <picture>
    <source media="(min-width: 381px) and (max-width: 768px)" srcSet={byDensity(160)} />
    {image}
  </picture> : image;
}
