import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isNetworkPath } from "@/lib/media-storage";

const execFileAsync = promisify(execFile);

async function windowsPartitions() {
  const script = 'Get-Partition | ForEach-Object { $disk = $_.DiskNumber; $_.AccessPaths | ForEach-Object { "$disk`t$_" } }';
  try {
    const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 5000 });
    return stdout.split(/\r?\n/).flatMap(line => {
      const match = /^(\d+)\t(.+)$/.exec(line.trim());
      return match ? [{ disk: match[1], volume: windowsVolumePrefix(match[2]) }] : [];
    }).sort((a, b) => b.volume.length - a.volume.length);
  } catch {
    return [];
  }
}

const windowsVolumePrefix = (name: string) => name.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase() + "\\";

/** Windows에서는 파티션의 실제 디스크를 비교한다. 볼륨을 확인할 수 있는 환경에서는 장치 번호도 사용한다. */
export function sameBackupDisk(destination: string) {
  const devices = new Map<string, Promise<number | null>>();
  let partitions: ReturnType<typeof windowsPartitions> | undefined;
  const device = (value: string) => {
    let result = devices.get(value);
    if (!result) {
      result = fs.stat(value).then(stat => stat.dev || null, () => null);
      devices.set(value, result);
    }
    return result;
  };
  return async (source: string) => {
    if (isNetworkPath(destination) || isNetworkPath(source)) return false;
    const [targetDevice, sourceDevice] = await Promise.all([device(destination), device(source)]);
    if (targetDevice !== null && targetDevice === sourceDevice) return true;
    if (process.platform !== "win32") return false;
    const volumes = await (partitions ??= windowsPartitions());
    const disk = (value: string) => {
      const name = windowsVolumePrefix(value);
      return volumes.find(entry => name.startsWith(entry.volume))?.disk;
    };
    const targetDisk = disk(destination);
    return targetDisk !== undefined && targetDisk === disk(source);
  };
}
