# Media Archiver Implementation Plan

> **For Antigravity:** REQUIRED WORKFLOW: Use `.agent/workflows/execute-plan.md` to execute this plan in single-flow mode.

**Goal:** 관심 있는 인물의 미디어(영상/사진)를 유튜브 등에서 자동 다운로드하고 분류/검색할 수 있는 로컬 웹 앱 구축.

**Architecture:** Next.js App Router를 사용하여 프론트엔드와 백엔드를 통합 구현하며, 데이터는 SQLite에 저장하고 `yt-dlp`를 활용해 영상을 다운로드합니다.

**Tech Stack:** Next.js (React), Vanilla CSS, Prisma, SQLite, yt-dlp (Python)

---

### Task 1: Next.js 프로젝트 스캐폴딩 및 초기 설정

**Files:**
- Create: `.gitignore`, `package.json`, `app/` directory

**Step 1: Next.js 앱 초기화 실행**
Run: `npx -y create-next-app@latest . --typescript --eslint --no-tailwind --no-src-dir --app --import-alias "@/*" --use-npm`
Expected: 프로젝트 파일들이 정상적으로 생성됨.

**Step 2: Commit**
```bash
git add .
git commit -m "chore: setup next.js project"
```

### Task 2: Prisma 설정 및 DB 스키마 작성

**Files:**
- Create: `prisma/schema.prisma`

**Step 1: Prisma 설치 및 초기화**
Run: `npm install prisma --save-dev && npm install @prisma/client && npx prisma init --datasource-provider sqlite`
Expected: `prisma/schema.prisma` 및 `.env` 파일이 생성됨.

**Step 2: 스키마 작성**
`prisma/schema.prisma` 파일을 열고 Person, Media, Tag, MediaTag 모델을 추가.
(이때 `docs/plans/2026-06-04-media-archiver-design.md`에 정의된 모델을 사용)

**Step 3: DB 마이그레이션 실행**
Run: `npx prisma db push`
Expected: SQLite 데이터베이스 파일이 생성되고 스키마가 적용됨.

**Step 4: Commit**
```bash
git add prisma/ .env package.json package-lock.json
git commit -m "feat: setup prisma and database schema"
```

### Task 3: yt-dlp 유틸리티 연동 (백엔드 로직)

**Files:**
- Create: `lib/downloader.ts`

**Step 1: 파일 시스템 및 프로세스 유틸리티 작성**
`child_process`를 활용하여 `yt-dlp`를 실행하고 그 결과(제목, 썸네일, 파일경로)를 JSON으로 받아오는 함수 작성. 다운로드 디렉토리(`public/media`)가 없으면 생성하는 로직 포함.

**Step 2: Commit**
```bash
git add lib/downloader.ts
git commit -m "feat: add yt-dlp downloader utility"
```

### Task 4: API 라우트 구현 (다운로드 및 DB 저장)

**Files:**
- Create: `app/api/media/route.ts`

**Step 1: 다운로드 API 엔드포인트 작성**
`POST /api/media` 라우트를 만들어 URL을 입력받고, `lib/downloader.ts`를 호출하여 영상을 `public/media`에 저장한 뒤 DB(Prisma)의 `Media` 테이블에 기록하는 로직 작성.

**Step 2: Commit**
```bash
git add app/api/media/route.ts
git commit -m "feat: implement media download api route"
```

### Task 5: 홈 화면 및 레이아웃 구현 (UI)

**Files:**
- Modify: `app/globals.css` (Vanilla CSS 디자인 적용)
- Modify: `app/page.tsx` (메인 대시보드 및 미디어 목록)
- Create: `components/MediaCard.tsx`

**Step 1: CSS 및 공통 레이아웃 작성**
모던하고 미려한 디자인(다크 모드 또는 깔끔한 라이트 모드)을 위한 변수와 기본 스타일링을 `globals.css`에 작성.

**Step 2: 홈 화면 및 리스트 UI 작성**
저장된 미디어 목록을 DB에서 불러와 그리드 형태로 보여주는 UI 작성. 

**Step 3: Commit**
```bash
git add app/globals.css app/page.tsx components/MediaCard.tsx
git commit -m "feat: implement home page and modern styling"
```

### Task 6: 미디어 추가 화면 구현 (UI)

**Files:**
- Create: `app/add/page.tsx`

**Step 1: URL 입력 폼 및 다운로드 로직 연동**
사용자가 URL, 태그, 메모를 입력할 수 있는 폼 디자인 구성. 제출 시 `/api/media`를 호출하며, 다운로드 진행 중임을 알리는 Loading State 표시.

**Step 2: Commit**
```bash
git add app/add/page.tsx
git commit -m "feat: implement add media form"
```
