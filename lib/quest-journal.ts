export type QuestCounts = { completed: number; favorites: number };

export function questRank({ completed, favorites }: QuestCounts) {
  const xp = completed * 10 + favorites * 5;
  const level = 1 + Math.floor(xp / 100);
  const title = level >= 20 ? "별빛의 용사" : level >= 10 ? "왕국의 수호자" :
    level >= 5 ? "달빛 기사" : level >= 2 ? "숲의 정찰대원" : "새내기 모험가";
  return { xp, level, title, progress: xp % 100 };
}
