"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { useDownloads, refreshDownloads } from "@/lib/use-downloads";
import Icon from "./Icon";
import styles from "./WorkCenter.module.css";

const WorkCenterDialog = dynamic(() => import("./WorkCenterDialog"), { ssr: false });

export default function WorkCenter({ deferDownloads = false }: { deferDownloads?: boolean }) {
  const [visible, setVisible] = useState(false);
  const [activeTasks, setActiveTasks] = useState(0);
  const { active, storage } = useDownloads(true, deferDownloads, "summary");

  const handleClose = useCallback(() => {
    setVisible(false);
    setActiveTasks(0);
  }, []);

  const storageWarning = storage?.reachable === false ? "저장소 연결 끊김" : storage?.lowSpace ? "공간 부족"
    : storage?.slow ? "응답 지연" : "";
  const count = active + (visible ? activeTasks : 0);

  return <>
    <button type="button" className={"icon-btn " + styles.trigger} title={storageWarning || "작업 센터"} aria-label={"작업 센터" + (storageWarning ? " · " + storageWarning : "") + (count ? " · 진행 중 " + count + "개" : "")} aria-haspopup="dialog"
      onClick={() => { if (deferDownloads) void refreshDownloads(); setVisible(true); }}>
      <Icon name="bell" size={18} />{storageWarning ? <b className={styles.warning}>!</b> : count > 0 && <b>{count}</b>}
    </button>
    {visible && (
      <WorkCenterDialog
        onClose={handleClose}
        onActiveTasksChange={setActiveTasks}
      />
    )}
  </>;
}
