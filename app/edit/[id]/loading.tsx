// 수정 화면을 불러오는 동안 보여주는 스켈레톤
export default function Loading() {
  return (
    <div className="page-narrow" aria-busy="true" aria-label="수정 화면을 불러오는 중">
      <div className="skeleton" style={{ width: 90, height: 28, marginBottom: 16 }} />
      <div className="skeleton" style={{ width: 200, height: 34, marginBottom: 10 }} />
      <div className="skeleton" style={{ width: "60%", height: 16, marginBottom: 24 }} />
      <div className="stack">
        <div className="skeleton" style={{ aspectRatio: "16 / 9", borderRadius: 16 }} />
        <div className="skeleton" style={{ height: 360, borderRadius: 16 }} />
      </div>
    </div>
  );
}
