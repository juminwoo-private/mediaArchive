// 재생 화면을 불러오는 동안 보여주는 스켈레톤
export default function Loading() {
  return (
    <div className="play-page" aria-busy="true" aria-label="영상을 불러오는 중">
      <div className="play-topbar">
        <div className="skeleton" style={{ width: 96, height: 30 }} />
        <div className="skeleton" style={{ width: 190, height: 32, borderRadius: 999 }} />
      </div>
      <div className="skeleton" style={{ aspectRatio: "16 / 9", borderRadius: 16 }} />
      <div className="skeleton" style={{ width: "70%", height: 30, margin: "1.25rem 0 0.75rem" }} />
      <div className="skeleton" style={{ width: "40%", height: 18 }} />
      <div className="skeleton" style={{ height: 120, borderRadius: 16, marginTop: "1rem" }} />
    </div>
  );
}
