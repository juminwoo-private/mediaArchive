import Image from "next/image";
import { personImageSrc } from "@/lib/media-url";

interface PersonAvatarProps {
  person: { id?: string; name: string; profileImage?: string | null };
  /** avatar(기본)·avatar-xs 등 크기 클래스 */
  className?: string;
  /** 프로필 사진이 없을 때 대신 보여줄 이미지 (최근 썸네일 등) */
  fallbackSrc?: string | null;
}

/** 인물 동그라미: 프로필 사진 → 대체 이미지 → 이름 첫 글자 순 */
export default function PersonAvatar({ person, className = "avatar", fallbackSrc = null }: PersonAvatarProps) {
  const src = (person.id ? personImageSrc({ id: person.id, profileImage: person.profileImage }) : null) ?? fallbackSrc;
  return (
    <span className={`${className}${src ? " has-photo" : ""}`} aria-hidden="true">
      {src ? <Image src={src} alt="" fill unoptimized /> : person.name.charAt(0)}
    </span>
  );
}
