import path from "node:path";

/** 런타임 데이터는 코드 폴더와 독립적으로 설정한다. 기존 설치의 기본값은 유지한다. */
export function dataDirectory() {
  return path.resolve(/* turbopackIgnore: true */ process.env.MEDIA_ARCHIVE_DATA_DIR?.trim() || path.join(/* turbopackIgnore: true */ process.cwd(), "prisma"));
}

export function mediaDirectory() {
  return path.resolve(/* turbopackIgnore: true */ process.env.MEDIA_ARCHIVE_MEDIA_DIR?.trim() ||
    (process.env.MEDIA_ARCHIVE_DATA_DIR ? path.join(/* turbopackIgnore: true */ dataDirectory(), "media") : path.join(/* turbopackIgnore: true */ process.cwd(), "public", "media")));
}

export function databasePath() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("file:")) return null;
  const value = url.slice(5);
  return path.isAbsolute(value) ? path.resolve(/* turbopackIgnore: true */ value) : path.resolve(/* turbopackIgnore: true */ process.cwd(), "prisma", value);
}

export const backupDirectory = () => path.join(/* turbopackIgnore: true */ dataDirectory(), "backups");
