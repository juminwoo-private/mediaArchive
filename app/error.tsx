"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";

export default function ErrorPage({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="empty-state" role="alert">
      <div className="empty-state-icon is-danger">
        <Icon name="alertTriangle" size={28} />
      </div>
      <h1 className="empty-state-title">화면을 불러오지 못했습니다</h1>
      <p className="empty-state-desc">
        일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.
      </p>
      <div className="empty-state-actions">
        <button type="button" className="btn btn-primary" onClick={() => unstable_retry()}>
          <Icon name="refresh" size={16} />
          다시 시도
        </button>
        <Link href="/" className="btn btn-secondary">
          라이브러리로 이동
        </Link>
      </div>
    </div>
  );
}
