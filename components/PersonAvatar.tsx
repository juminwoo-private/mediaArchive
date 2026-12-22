import ResponsiveThumbnail from "@/components/ResponsiveThumbnail";
import { personImageSrc } from "@/lib/media-url";

interface PersonAvatarProps {
  person: { id?: string; name: string; profileImage?: string | null };
  /** avatar(기본)·avatar-xs 등 크기 클래스 */
  className?: string;
  /** 프로필 사진이 없을 때 대신 보여줄 이미지 (최근 썸네일 등) */
  fallbackSrc?: string | null;
  /** 표시 크기. 정사각형에 가로 사진을 채우므로 동그라미 지름의 약 1.8배 (기본값은 작은 동그라미용) */
  sizes?: string;
  onImageError?: () => void;
}

/** 인물 동그라미: 프로필 사진 → 대체 이미지 → 이름 첫 글자 순 */
export default function PersonAvatar({ person, className = "avatar", fallbackSrc = null, sizes = "64px", onImageError }: PersonAvatarProps) {
  const src = (person.id ? personImageSrc({ id: person.id, profileImage: person.profileImage }) : null) ?? fallbackSrc;
  return (
    <span className={`${className}${src ? " has-photo" : ""}`} aria-hidden="true">
      {src ? <ResponsiveThumbnail key={src} src={src} alt="" sizes={sizes} onError={onImageError} /> : person.name.charAt(0)}
    </span>
  );
}
