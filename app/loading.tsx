// 라이브러리(홈) 데이터를 불러오는 동안: 아직 채우지 않은 바인더 칸처럼 점선 빈 카드 자리를 보여 준다
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="라이브러리를 불러오는 중">
      <div className="page-header">
        <div>
          <div className="skeleton" style={{ width: 160, height: 34 }} />
          <div className="skeleton" style={{ width: 240, height: 16, marginTop: 12 }} />
        </div>
      </div>
      <div className="library-toolbar">
        <div className="skeleton library-search" style={{ height: 44, borderRadius: 12 }} />
        <div className="skeleton library-sort" style={{ height: 44, borderRadius: 12 }} />
      </div>
      <div className="skeleton" style={{ height: 96, borderRadius: 16, marginBottom: "1.25rem" }} />
      <div className="media-grid">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="card-slot" aria-hidden="true">
            <div className="card-slot-thumb">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <rect x="4" y="3" width="16" height="18" rx="2.5" />
                <path d="M12 9v6M9 12h6" />
              </svg>
            </div>
            <div className="card-slot-line" style={{ width: "40%" }} />
            <div className="card-slot-line" style={{ width: "86%" }} />
            <div className="card-slot-line" style={{ width: "62%" }} />
          </div>
        ))}
      </div>
    </div>
  );
}
