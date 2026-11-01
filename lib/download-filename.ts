/** Attachment filename with an ASCII fallback and a UTF-8 name for modern browsers. */
export function attachmentFilename(title: string, suffix: string): string {
  const safeTitle = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\uD800-\uDFFF]/g, " ").trim().slice(0, 100) || "subtitles";
  const filename = encodeURIComponent(`${safeTitle}${suffix}`).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="subtitles${suffix}"; filename*=UTF-8''${filename}`;
}
