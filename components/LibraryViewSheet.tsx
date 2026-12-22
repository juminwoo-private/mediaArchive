"use client";

import { useRef } from "react";
import Icon from "@/components/Icon";
import styles from "./LibraryViewSheet.module.css";

export interface ViewOptionGroup {
  label: string;
  options: { key: string | number; label: string; active: boolean; onSelect: () => void }[];
}

/** 휴대폰 보관함의 "보기" 버튼. PC에서 한 줄로 늘어놓는 보기 설정을 아래에서 올라오는 창 하나에 모은다 */
export default function LibraryViewSheet({ groups }: { groups: ViewOptionGroup[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm hide-desktop" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <Icon name="layoutGrid" size={15} />
        보기
      </button>
      <dialog ref={dialog} className={styles.sheet} aria-labelledby="library-view-title" onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}>
        <div className={styles.content}>
          <header>
            <h2 id="library-view-title">보기 설정</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => dialog.current?.close()}>닫기</button>
          </header>
          {groups.map(group => (
            <div key={group.label} role="group" aria-label={group.label}>
              <h3>{group.label}</h3>
              <div className={styles.options}>
                {group.options.map(option => (
                  <button key={option.key} type="button" aria-pressed={option.active} onClick={option.onSelect}>{option.label}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}
