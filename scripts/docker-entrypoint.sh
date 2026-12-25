#!/bin/sh
set -eu

DATA_DIR="${MEDIA_ARCHIVE_DATA_DIR:-/data}"
MEDIA_DIR="${MEDIA_ARCHIVE_MEDIA_DIR:-$DATA_DIR/media}"

mkdir -p "$DATA_DIR" "$MEDIA_DIR/persons" "$DATA_DIR/backups"

# DATABASE_URL이 file:/... 형태이고 DB 파일이 아직 없으면 빈 스키마 DB로 초기화한다
case "${DATABASE_URL:-}" in
  file:*)
    DB_PATH="${DATABASE_URL#file:}"
    case "$DB_PATH" in
      /*) ;;
      *) DB_PATH="/app/prisma/$DB_PATH" ;;
    esac
    mkdir -p "$(dirname "$DB_PATH")"
    if [ ! -f "$DB_PATH" ] && [ -f /app/prisma/empty.db ]; then
      cp /app/prisma/empty.db "$DB_PATH"
      echo "[entrypoint] initialized new database at $DB_PATH"
    fi
    ;;
esac

# 설정 화면에서 예약한 DB 복원이 있으면 서버 기동 전에 안전하게 반영한다
node -e "require('./scripts/restore-library.cjs').applyPendingRestore().catch(err => { console.error('[entrypoint] restore failed:', err); process.exit(1); });"

exec node server.js
