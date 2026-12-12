"use client";

import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";

type TrashItem = { id: string; deletedAt: string };
const restoreBatchSize = 50;

export function useTrashUndo() {
  const router = useRouter();
  const toast = useToast();

  return (message: string, items: TrashItem[]) => {
    let started = false;
    toast(message, "success", items.length ? {
      label: "실행 취소",
      run: async () => {
        if (started) return;
        started = true;
        let restored = 0;
        let errorMessage = "";
        for (let offset = 0; offset < items.length; offset += restoreBatchSize) {
          try {
            const res = await fetch("/api/library/trash", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ items: items.slice(offset, offset + restoreBatchSize) }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            restored += data.restored;
          } catch (error) {
            errorMessage ||= (error as Error).message || "복원 요청에 실패했습니다.";
          }
        }
        if (restored) router.refresh();
        if (restored === items.length) {
          toast(items.length === 1 ? "영상을 복원했습니다." : `${restored}개 영상을 복원했습니다.`, "success");
        } else {
          toast(`${restored ? `${restored}개 영상을 복원했습니다. ` : ""}${errorMessage || "일부 항목을 복원하지 못했습니다."} 휴지통에서 상태를 확인해 주세요.`, "error");
        }
      },
    } : undefined);
  };
}
