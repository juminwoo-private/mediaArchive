"use client";

import { useState } from "react";
import Icon from "@/components/Icon";
import type { AnniversaryMatch } from "@/lib/anniversary";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./AnniversaryBanner.module.css";

interface ConfettiPiece {
  id: number;
  left: number;
  delay: number;
  color: string;
}

const CONFETTI_COLORS = ["#e03a62", "#7c5cff", "#2563eb", "#10b981", "#f59e0b"];

export default function AnniversaryBanner({ personName, matches }: { personName: string; matches: AnniversaryMatch[] }) {
  const [confetti, setConfetti] = useState<ConfettiPiece[]>([]);
  if (!matches.length) return null;

  const primary = matches[0];
  const isToday = primary.daysUntil === 0;
  const suffix = primary.yearsCount && primary.yearsCount > 0 && primary.kind === "debut"
    ? ` ${primary.yearsCount}주년`
    : "";

  const burst = () => {
    playTactileSound("chime");
    const stamp = Date.now();
    const pieces: ConfettiPiece[] = Array.from({ length: 20 }, (_, i) => ({
      id: stamp + i,
      left: 4 + ((i * 19) % 92),
      delay: (i % 5) * 45,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    }));
    setConfetti(pieces);
    window.setTimeout(() => {
      setConfetti(prev => prev.filter(p => p.id < stamp || p.id >= stamp + 20));
    }, 1500);
  };

  return (
    <section className={styles.banner} data-today={isToday || undefined} aria-label="기념일 안내">
      <div className={styles.copy}>
        <span className={styles.badge}>
          <Icon name="sparkles" size={14} />
          {isToday ? "TODAY CELEBRATION" : `D-${primary.daysUntil}`}
        </span>
        <strong>
          {isToday
            ? `오늘은 ${personName}의 ${primary.label}${suffix}이에요!`
            : `${personName} ${primary.label}${suffix}까지 ${primary.daysUntil}일 남았어요 (${primary.month}.${primary.day})`}
        </strong>
      </div>
      {isToday && (
        <button type="button" className={styles.btn} onClick={burst}>
          축하 컨페티
        </button>
      )}
      {confetti.length > 0 && (
        <div className={styles.confettiLayer} aria-hidden="true">
          {confetti.map(piece => (
            <span
              key={piece.id}
              className={styles.confetti}
              style={{ left: `${piece.left}%`, animationDelay: `${piece.delay}ms`, background: piece.color }}
            />
          ))}
        </div>
      )}
    </section>
  );
}
