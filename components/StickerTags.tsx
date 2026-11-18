import { stickerTone } from "@/lib/format-media";

interface StickerTagsProps {
  names: string[];
  /** 보여 줄 최대 개수. 나머지는 +N으로 */
  max: number;
  className?: string;
}

/** 태그를 스티커 칩으로. 색은 태그 이름으로 정해진다 (lib/format-media.ts stickerTone) */
export default function StickerTags({ names, max, className = "" }: StickerTagsProps) {
  if (names.length === 0) return null;
  const rest = names.length - max;
  return (
    <span className={`sticker-tags ${className}`.trim()} title={names.map(name => `#${name}`).join(" ")}>
      {names.slice(0, max).map(name => (
        <span key={name} className={`sticker sticker-${stickerTone(name)}`}>#{name}</span>
      ))}
      {rest > 0 && <span className="sticker sticker-more">+{rest}</span>}
    </span>
  );
}
