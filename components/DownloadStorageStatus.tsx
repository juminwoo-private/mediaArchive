import Icon from "@/components/Icon";
import { formatFileSize } from "@/lib/format-file-size";
import type { DownloadStorageStatus as StorageStatus } from "@/lib/media-storage";

export default function DownloadStorageStatus({ storage, waiting, paused }: {
  storage: StorageStatus | null;
  waiting?: string | null;
  paused?: boolean;
}) {
  const warning = Boolean(waiting || storage?.reachable === false || storage?.lowSpace);
  const label = !storage ? "저장소 확인 중…" : storage.network
    ? (storage.reachable ? "NAS 연결됨" : "NAS 연결 안 됨")
    : "서버 로컬 저장소";

  return (
    <div className={`alert ${warning ? "alert-warning" : "alert-info"}`}>
      <Icon name={warning ? "alertCircle" : "hardDrive"} size={18} />
      <div className="alert-body">
        <strong>{label}</strong>
        {storage?.disk ? ` · ${formatFileSize(storage.disk.freeBytes)} 남음`
          : storage?.reachable !== false && storage ? " · 남은 용량 확인 불가" : null}
        <div role="status">
          {waiting ? (
            <p>{waiting}{paused ? " · 대기열 일시정지 중" : " · 저장할 수 있게 되면 자동으로 다시 시작합니다."}</p>
          ) : storage?.lowSpace ? <p>남은 공간이 1 GiB 미만이라 새 다운로드를 대기시킵니다.</p> : null}
        </div>
      </div>
    </div>
  );
}
