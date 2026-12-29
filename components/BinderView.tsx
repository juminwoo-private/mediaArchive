import type { ReactNode } from "react";
import Icon from "@/components/Icon";
import { BINDER_PAGE_SIZE } from "@/lib/media-filter";
import styles from "./BinderView.module.css";

interface BinderViewProps {
  children: ReactNode;
  count: number;
  page: number;
  totalPages: number;
  onTurnPage: (page: number) => void;
}

export default function BinderView({ children, count, page, totalPages, onTurnPage }: BinderViewProps) {
  return (
    <section className={styles.binder} aria-label="포토카드 바인더">
      <nav className={styles.navigator} aria-label="바인더 페이지 이동">
        <button type="button" className="icon-btn" disabled={page === 1} aria-label="이전 바인더 페이지" title="이전 바인더 페이지" onClick={() => onTurnPage(page - 1)}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <span role="status">{page} / {totalPages}페이지</span>
        <button type="button" className="icon-btn" disabled={page >= totalPages} aria-label="다음 바인더 페이지" title="다음 바인더 페이지" onClick={() => onTurnPage(page + 1)}>
          <Icon name="chevronRight" size={18} />
        </button>
      </nav>
      <div className={styles.sheet} key={page}>
        <div className={styles.spine} aria-hidden="true">
          <span className={styles.ring} />
          <span className={styles.ring} />
          <span className={styles.ring} />
        </div>
        {children}
        {Array.from({ length: Math.max(0, BINDER_PAGE_SIZE - count) }, (_, i) => <span key={i} className={styles.emptyPocket} aria-hidden="true" />)}
      </div>
    </section>
  );
}
