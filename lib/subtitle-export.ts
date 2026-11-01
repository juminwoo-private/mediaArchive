import type { AutoCue } from "@/lib/auto-subtitles";

/** SRT timestamps can exceed 24 hours, unlike Date-based formatting. */
function srtTime(seconds: number): string {
  const milliseconds = Math.round(seconds * 1000);
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor(milliseconds / 60_000) % 60;
  const secs = Math.floor(milliseconds / 1000) % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(milliseconds % 1000).padStart(3, "0")}`;
}

/** Export the same nonempty translated or fallback lines shown by the player. */
export function translatedCuesToSrt(cues: AutoCue[]): string | null {
  const available = cues.filter(cue => typeof cue.ko === "string" && cue.ko.trim() && Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.start >= 0 && cue.end > cue.start)
    .sort((a, b) => a.start - b.start);
  if (!available.length) return null;
  return available.map((cue, index) => `${index + 1}\r\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\r\n${cue.ko!.trim().replace(/\r\n?/g, "\n").replace(/\n\s*\n/g, "\n").replace(/\n/g, "\r\n")}\r\n`).join("\r\n");
}
