import Link from "next/link";
import Icon from "@/components/Icon";

export default function NotFound() {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">
        <Icon name="film" size={28} />
      </div>
      <h1 className="empty-state-title">페이지를 찾을 수 없습니다</h1>
      <p className="empty-state-desc">
        요청하신 영상이나 페이지가 삭제되었거나 주소가 잘못되었습니다.
      </p>
      <div className="empty-state-actions">
        <Link href="/" className="btn btn-primary">
          <Icon name="home" size={16} />
          라이브러리로 이동
        </Link>
      </div>
    </div>
  );
}
