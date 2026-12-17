export type QuestCounts = { completed: number; favorites: number };

export function questRank({ completed, favorites }: QuestCounts) {
  const xp = completed * 10 + favorites * 5;
  const level = 1 + Math.floor(xp / 100);
  const title = level >= 20 ? "별빛의 용사" : level >= 10 ? "왕국의 수호자" :
    level >= 5 ? "달빛 기사" : level >= 2 ? "숲의 정찰대원" : "새내기 모험가";
  return { xp, level, title, progress: xp % 100 };
}

/** A completed page stays full until the first point of the next page. */
export function collectionPage(mode: "dragonball" | "chiikawa", counts: QuestCounts) {
  const total = counts.completed * 2 + counts.favorites;
  const slots = mode === "dragonball" ? 7 : 5;
  const cost = mode === "dragonball" ? 4 : 3;
  const size = slots * cost;
  const page = Math.max(1, Math.ceil(total / size));
  const points = total - (page - 1) * size;
  const collected = Math.floor(points / cost);
  const remaining = collected === slots ? 0 : cost - points % cost;
  return { total, page, slots, cost, collected, remaining };
}
