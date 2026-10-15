// 영상 길이·해상도·용량 확인 (서버 전용)
import fs from "fs";
import { spawn } from "child_process";
import { findFfmpeg } from "@/lib/downloader";

export interface MediaInfo {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fileSize: number | null;
}

/**
 * ffmpeg -i 출력(stderr)에서 길이와 영상 해상도를 읽는다.
 * ffprobe가 번들되어 있지 않아 ffmpeg의 정보 출력을 사용한다 (입력만 지정하면 종료 코드 1로 끝나는 것이 정상).
 */
export function probeMediaInfo(fullPath: string): Promise<MediaInfo> {
  const fileSize = fs.existsSync(fullPath) ? fs.statSync(fullPath).size : null;
  const ffmpeg = findFfmpeg();
  if (!ffmpeg || fileSize === null) return Promise.resolve({ durationSec: null, width: null, height: null, fileSize });

  return new Promise(resolve => {
    const child = spawn(ffmpeg, ["-hide_banner", "-i", fullPath], { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    const finish = () => {
      const duration = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const size = stderr.match(/Stream #[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/);
      resolve({
        durationSec: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : null,
        width: size ? Number(size[1]) : null,
        height: size ? Number(size[2]) : null,
        fileSize,
      });
    };
    child.on("close", finish);
    child.on("error", finish);
  });
}
