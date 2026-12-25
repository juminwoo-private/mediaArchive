# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS deps
WORKDIR /app

ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-bookworm-slim AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV PUPPETEER_SKIP_DOWNLOAD=true

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Prisma 클라이언트 생성 및 최초 실행용 빈 SQLite 스키마 템플릿 생성
RUN npx prisma generate \
  && DATABASE_URL="file:/tmp/empty.db" npx prisma db push --skip-generate \
  && npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=7788
ENV HOSTNAME=0.0.0.0
ENV TZ=Asia/Seoul
ENV MEDIA_ARCHIVE_DATA_DIR=/data
ENV MEDIA_ARCHIVE_MEDIA_DIR=/data/media
ENV MEDIA_ARCHIVE_ALLOWED_MEDIA_ROOTS=/nas
ENV DATABASE_URL=file:/data/library.db
ENV FFMPEG_PATH=/usr/bin/ffmpeg
ENV FFMPEG_THREADS=2
ENV UV_THREADPOOL_SIZE=12
ENV NODE_OPTIONS=--max-old-space-size=512

# ffmpeg, python3, 최신 yt-dlp 설치 (YouTube 다운로드·자동 수집·720p 변환용)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg openssl python3 tzdata \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
RUN rm -rf /app/public/media

COPY --from=builder /tmp/empty.db /app/prisma/empty.db
COPY --from=builder /app/scripts/restore-library.cjs /app/scripts/restore-library.cjs
COPY --from=builder /app/scripts/lease-process.cjs /app/scripts/lease-process.cjs
COPY --from=builder /app/scripts/reset-password.cjs /app/scripts/reset-password.cjs
COPY --from=builder /app/scripts/align-lyrics.py /app/scripts/align-lyrics.py
COPY --from=builder /app/scripts/docker-entrypoint.sh /app/scripts/docker-entrypoint.sh

RUN sed -i 's/\r$//' /app/scripts/docker-entrypoint.sh \
  && chmod +x /app/scripts/docker-entrypoint.sh \
  && mkdir -p /data/media/persons /data/backups /nas

EXPOSE 7788

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7788/api/auth/session >/dev/null || exit 1

ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
