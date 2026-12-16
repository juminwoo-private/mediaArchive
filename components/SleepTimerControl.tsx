"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Icon from "@/components/Icon";
import { MAX_SLEEP_MINUTES, type SleepTimerSession } from "@/lib/sleep-timer";
import styles from "./SleepTimerControl.module.css";

const timePresets = [15, 30, 60];
const noTimer = () => null;

export default function SleepTimerControl({ session, mini = false }: { session: SleepTimerSession; mini?: boolean }) {
  const timer = useSyncExternalStore(session.subscribe, session.getTimer, noTimer);
  const [seconds, setSeconds] = useState(0);
  const [minutes, setMinutes] = useState("");
  const endsAt = timer?.kind === "time" ? timer.endsAt : null;

  useEffect(() => {
    if (endsAt === null) return;
    const update = () => setSeconds(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)));
    const first = window.setTimeout(update, 0);
    const tick = window.setInterval(update, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(tick);
    };
  }, [endsAt]);

  const remaining = timer?.kind === "tracks" ? `${timer.remaining}곡 남음` : timer
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} 남음`
    : null;

  return (
    <details className={`${styles.control}${mini ? ` ${styles.mini}` : ""}`}>
      <summary className="btn btn-ghost btn-sm" aria-label={remaining ? `취침 타이머, ${remaining}` : "취침 타이머"}>
        <Icon name="clock" size={16} />
        {!mini || !remaining ? "취침 타이머" : null}
        {remaining && <span className={styles.remaining}>{remaining}</span>}
      </summary>
      <div className={styles.options}>
        <div className={styles.choices}>
          {timePresets.map(preset => (
            <button key={preset} className="btn btn-secondary btn-sm" type="button" onClick={() => session.setMinutes(preset)}>{preset}분</button>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => session.setTracks(1)}>현재 영상 끝</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => session.setTracks(3)}>3곡 후</button>
        </div>
        <form className={styles.custom} onSubmit={event => {
          event.preventDefault();
          session.setMinutes(Number(minutes));
        }}>
          <input className="input-field" type="number" min={1} max={MAX_SLEEP_MINUTES} step={1} value={minutes}
            onChange={event => setMinutes(event.target.value)} placeholder="분" aria-label="직접 입력할 시간(분)" required />
          <button type="submit" className="btn btn-secondary btn-sm">직접 설정</button>
          {timer && <button className="btn btn-ghost btn-sm" type="button" onClick={session.cancel}>취소</button>}
        </form>
      </div>
    </details>
  );
}
