import LoginLink from "@/components/LoginLink";
import Icon from "@/components/Icon";

/** 로그인해야 쓸 수 있는 화면의 안내 */
export default function LoginRequired({ description }: { description: string }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon"><Icon name="lock" size={28} /></div>
      <h1 className="empty-state-title">로그인이 필요합니다</h1>
      <p className="empty-state-desc">{description}</p>
      <div className="empty-state-actions">
        <LoginLink className="btn btn-primary"><Icon name="logIn" size={16} />로그인</LoginLink>
      </div>
    </div>
  );
}
