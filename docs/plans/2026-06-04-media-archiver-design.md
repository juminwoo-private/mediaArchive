# Media Archiver Design Document

## 1. Overview
관심 있는 인물(가수, 배우 등)의 영상이나 사진을 YouTube 및 웹사이트에서 다운로드하여 로컬 환경에 저장하고, 이를 분류 및 검색할 수 있는 애플리케이션. 사용자는 로컬 서버를 통해 브라우저에서 현대적인 UI로 미디어를 관리합니다.

## 2. Architecture
- **Framework**: Next.js (App Router, React 기반 프론트엔드/백엔드 통합)
- **Database**: SQLite (Prisma ORM 활용)
- **Downloader**: `yt-dlp` (Node.js의 `child_process`를 통해 백엔드 API에서 호출)
- **Storage**: 영상, 사진, 썸네일 등 모든 미디어 파일은 프로젝트 내 `public/media` 하위 폴더에 안전하게 로컬 저장

## 3. Core Features
1. **자유로운 카테고리 분류**: 인물별, 태그별(예: 배우, 가수, 예능 등) 카테고리 생성.
2. **강력한 텍스트 검색**: 영상/사진의 제목, 연결된 인물 이름, 태그 내용을 바탕으로 한 통합 검색.
3. **개별 메모 기능**: 각각의 미디어 항목마다 사용자가 직접 부가 설명이나 메모 작성.
4. **메타데이터 자동 수집**: URL 입력 시 썸네일, 제목 등을 자동으로 파싱하여 보여주며 다운로드 진행.

## 4. Data Model (DB Schema)
- **Person (인물)**: `id`, `name`, `profileImage`
- **Media (영상/사진)**: `id`, `title`, `filePath`, `thumbnailPath`, `sourceUrl`, `memo`, `type`(VIDEO/IMAGE), `personId`, `createdAt`
- **Tag (카테고리/태그)**: `id`, `name`
- **MediaTag (다대다 연결)**: `mediaId`, `tagId`

## 5. UI/UX 및 에러 처리
- **화면 구성(Pages)**:
  - `Home (대시보드)`: 최근 추가 미디어 나열, 통합 검색바, 카테고리 리스트.
  - `Add Media`: URL 입력 즉시 미리보기 제공. 메모/태그 작성 후 "다운로드 시작". 다운로드 중에는 진행 상태(Loading/Progress) 표시.
  - `Gallery View`: 넷플릭스나 핀터레스트 형태의 세련된 그리드 레이아웃 갤러리.
  - `Detail View`: 비디오 플레이어 탑재 및 사진 원본 보기, 메모 수정 기능.
- **에러 처리**: URL 접근 불가 시 명확한 에러 얼럿 표시. 비동기 다운로드 실패 시 사용자가 재시도할 수 있도록 UI에 반영.
