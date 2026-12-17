import Icon from "@/components/Icon";

export function MediaCardSkeletons() {
  return (
    <div className="media-grid" aria-hidden="true">
      {Array.from({ length: 8 }, (_, index) => (
        <div className="card-slot" key={index}>
          <div className="card-slot-thumb"><Icon name="film" size={26} /></div>
          <div className="card-slot-body">
            <div className="card-slot-line" />
            <div className="card-slot-line" />
            <div className="card-slot-line" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function LibrarySkeleton({ home = false, compactHome = false }: { home?: boolean; compactHome?: boolean }) {
  return (
    <div className={home ? "library-page discovery-home" : "library-page"} data-home-loading={compactHome || undefined} aria-busy="true" aria-label="영상을 불러오는 중">
      {!home && <div className="page-header library-page-header" aria-hidden="true">
        <div className="skeleton library-load-title" />
      </div>}
      <div className="library-toolbar library-load-toolbar" aria-hidden="true">
        <div className="skeleton" />
        <div className="skeleton" />
      </div>
      {home ? (
        <div className="home-hero library-load-hero" aria-hidden="true">
          <div className="home-hero-body">
            <div className="skeleton library-load-title" />
            <div className="skeleton library-load-subtitle" />
            <div className="skeleton library-load-action" />
          </div>
          <div className="home-hero-sleeve"><div className="home-hero-media skeleton" /></div>
        </div>
      ) : <div className="library-search-summary" aria-hidden="true"><div className="skeleton library-load-subtitle" /></div>}
      <MediaCardSkeletons />
    </div>
  );
}
