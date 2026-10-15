// 라이브러리(홈) 데이터를 불러오는 동안 보여주는 스켈레톤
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
          <div key={i} className="media-card">
            <div className="skeleton" style={{ aspectRatio: "16 / 9", borderRadius: 0 }} />
            <div className="media-card-body">
              <div className="skeleton skeleton-text" style={{ width: "92%" }} />
              <div className="skeleton skeleton-text" style={{ width: "64%" }} />
              <div className="skeleton skeleton-text" style={{ width: "38%", marginTop: 6 }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
