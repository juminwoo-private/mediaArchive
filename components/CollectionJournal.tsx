import Link from "next/link";
import { collectionPage, type QuestCounts } from "@/lib/quest-journal";
import Icon from "./Icon";
import styles from "./CollectionJournal.module.css";

type Props = {
  mode: "dragonball" | "chiikawa";
  counts: QuestCounts | null;
  failed: boolean;
  retry: () => void;
};

const routes = [
  ["/library?watched=watched", "다 본 영상", "수련 완료", "소풍 앨범"],
  ["/library?fav=1", "즐겨찾기", "캡슐 보관소", "보물 주머니"],
  ["/library?watched=watching", "보는 중인 영상", "카메하우스", "쉬어 가는 곳"],
  ["/library?watched=unwatched", "안 본 영상", "근두운 탐색", "풀밭 산책"],
  ["/discover/stages", "무대 영상 도감", "천하제일 무도회", "친구들의 무대"],
  ["/stats", "나의 리포트", "전투력 기록", "오늘의 일기"],
] as const;

export default function CollectionJournal({ mode, counts, failed, retry }: Props) {
  const dragon = mode === "dragonball";
  const progress = counts && collectionPage(mode, counts);
  const unit = dragon ? "기" : "점";
  const title = dragon ? "드래곤 레이더" : "소풍 수첩";
  return <details className={styles.journal} data-complete={progress?.remaining === 0 || undefined}>
    <summary>
      <span className={styles.badge} aria-hidden="true" />
      <strong>{title}</strong>
      {progress && <>
        <span className={styles.stamps} aria-hidden="true">
          {Array.from({ length: progress.slots }, (_, i) => <i key={i} data-filled={i < progress.collected}
            style={dragon ? { backgroundPosition: (i * 100 / 6) + "% center" } : undefined} />)}
        </span>
        <b aria-label={dragon ? "드래곤볼 수집" : "간식 도장"}>{progress.collected}/{progress.slots}</b>
      </>}
      <Icon name="chevronDown" size={16} />
    </summary>
    <div className={styles.body}>
      {failed ? <button type="button" className="btn btn-secondary" onClick={retry}>기록 다시 불러오기</button>
        : progress ? <div className={styles.scene}>
          <div className={styles.caption}>
            <small>{dragon ? "수련" : "소풍"} {progress.page}회차 · {dragon ? "전투력 " : "누적 "}{progress.total}{unit}</small>
            <strong>{progress.remaining === 0 ? dragon ? "일곱 구슬 완성! 나와라, 신룡!" : "도장판 완성! 간식 시간이에요"
              : dragon ? "다음 구슬까지 " + progress.remaining + "기" : "다음 간식까지 " + progress.remaining + "점"}</strong>
          </div>
          <div className={styles.friends} aria-hidden="true"><i /><i /><i /></div>
        </div> : <p>기록을 읽고 있어요…</p>}
      <div className={styles.shortcuts}>
        {routes.map(([href, label, db, ck], i) => <Link key={href} href={href} prefetch={false}>
          <strong>{dragon ? db : ck}</strong>
          <span>{label}{counts && i < 2 && " " + (i === 0 ? counts.completed : counts.favorites) + "편"}</span>
        </Link>)}
      </div>
      {progress && <small>다 본 영상 2{unit} · 즐겨찾기 1{unit} · {progress.cost}{unit}마다 {dragon ? "구슬" : "도장"} 하나. 현재 보이는 보관함 기록을 기준으로 계산해요.</small>}
    </div>
  </details>;
}
