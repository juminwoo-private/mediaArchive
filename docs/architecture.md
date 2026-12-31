# MediaServer 프로그램 구조 문서

---

## 1. 전체 개요

YouTube URL을 입력하면 영상을 다운로드해 서버에 저장하고, 브라우저에서 스트리밍 재생할 수 있는 **개인용 미디어 아카이브 서버**입니다.

```
사용자 브라우저
      │
      │ HTTP 요청
      ▼
┌─────────────────────────────┐
│   Next.js 서버 (port 3000)  │
│                             │
│  페이지 (화면)               │
│  API (데이터 처리)            │
│  라이브러리 (공통 기능)        │
└──────────┬──────────────────┘
           │
     ┌─────┴──────┐
     │            │
     ▼            ▼
  SQLite DB    파일 시스템
 (dev.db)    (동영상/썸네일)
```

---

## 2. 기술 스택

| 항목 | 사용 기술 | 역할 |
|------|-----------|------|
| 프레임워크 | Next.js 16.2.7 (App Router) | 서버 + 화면 통합 |
| 언어 | TypeScript | 전체 코드 |
| UI 라이브러리 | React 19 | 화면 컴포넌트 |
| 스타일 | 전역 CSS 디자인 시스템 (`app/globals.css`) | 색상·간격 토큰, 버튼·카드·모달 등 공통 클래스, 반응형 |
| 글꼴 | Pretendard (`pretendard` 패키지의 dynamic-subset, OFL-1.1) | 한글 UI 글꼴 (빌드 시 번들, 외부 CDN 불필요). 조각 92개 중 화면에 나온 글자가 든 조각만 받는다. 이미지로 저장하는 기능은 `lib/canvas-fonts.ts`로 모든 조각을 받은 뒤 그리고, 통계 화면을 열 때 바로 그리는 무대 도감 카드는 카드에 쓰는 글자의 조각만 받는다 |
| 아이콘 | 자체 SVG 아이콘 (`components/Icon.tsx`) | 외부 아이콘 라이브러리 없이 사용 |
| DB | SQLite (파일 기반) | 데이터 저장 |
| DB ORM | Prisma 5.22 | DB 접근 추상화 |
| 인증 | JWT (jose 라이브러리) | 로그인 세션 |
| 비밀번호 | bcryptjs | 비밀번호 암호화 |
| 영상 다운로드 | yt-dlp (외부 실행파일) | YouTube 다운로드 |
| 영상 처리 | ffmpeg-static | 영상/음성 병합, 길이·해상도 읽기(`lib/media-probe.ts`) |
| 백그라운드 작업 | `instrumentation.ts` + DB 대기열(DownloadJob) | 서버 프로세스 안에서 다운로드를 한 번에 하나씩 처리 (창을 닫아도 계속) |

---

## 3. 데이터베이스 구조

### 사용 DB: SQLite

파일 한 개(`prisma/dev.db`)가 데이터베이스 전체입니다.  
별도 DB 서버 설치가 필요 없고 프로그램 폴더 안에 포함됩니다.  
이 PC에서는 2026-10-14부터 개발판(`npm run dev`)도 `.env`의 `DATABASE_URL`로 배포판 DB(`dist/MediaServer-Local/prisma/dev.db`)와 로그인 키를 같이 씁니다. 자세한 내용은 `docs/troubleshooting-portable-package.md`의 "개발판과 배포판이 같은 DB 쓰기"를 보세요.

---

### 테이블과 관계도

아래 그림은 기본 7개 테이블입니다. 즐겨찾기·이어보기·재생목록·다운로드 대기열용 5개 테이블은 그림 아래 표에 있습니다.

```
┌──────────┐         ┌──────────────┐         ┌──────────┐
│   User   │         │    Media     │         │  Person  │
├──────────┤         ├──────────────┤         ├──────────┤
│ id (PK)  │◄──┐     │ id (PK)      │ ┌──────►│ id (PK)  │
│ username │   │     │ title        │ │       │ name     │
│ password │   │     │ filePath     │ │       │ profileImage│
│ role     │   └─────│ userId (FK)  │ │       └──────────┘
│ createdAt│         │ personId(FK) │─┘
└──────────┘         │ thumbnailPath│
      │              │ sourceUrl    │
      │              │ memo         │
      │              │ recordedAt   │
      │              │ type         │
      │              │ viewCount    │
      │              │ durationSec  │  (길이·해상도·용량:
      │              │ width/height │   다운로드 시 저장,
      │              │ fileSize     │   기존 영상은 설정 화면에서 채움)
      │              │ createdAt    │
      │              └──────┬───────┘
      │                     │
      │              ┌──────┴───────┐
      │              │   MediaTag   │  (중간 테이블)
      │              ├──────────────┤
      │              │ mediaId (FK) │──► Media
      │              │ tagId (FK)   │──► Tag
      │              └──────────────┘
      │
      │              ┌──────────────┐
      └─────────────►│   Comment    │
                     ├──────────────┤
                     │ id (PK)      │
                     │ content      │
                     │ mediaId (FK) │──► Media
                     │ userId (FK)  │──► User
                     │ createdAt    │
                     │ updatedAt    │
                     └──────────────┘

┌──────────┐
│   Tag    │
├──────────┤
│ id (PK)  │◄── MediaTag (다대다 관계)
│ name     │
└──────────┘

┌──────────────┐
│   Settings   │
├──────────────┤
│ id (PK)      │  (독립 테이블, 앱 설정 저장)
│ key (unique) │
│ value        │
│ updatedAt    │
└──────────────┘
```

### 테이블별 설명

| 테이블 | 역할 |
|--------|------|
| **User** | 계정 정보. 첫 가입자는 자동으로 ADMIN, 이후는 USER |
| **Media** | 저장된 영상 1개. 파일 경로, 썸네일, 출처 URL 등 보관 |
| **Person** | 영상에 등장하는 인물. 같은 이름이면 같은 인물로 연결 |
| **Tag** | 태그 목록. 예: "라이브", "직캠" |
| **MediaTag** | Media ↔ Tag 다대다 연결 (영상 하나에 태그 여러 개) |
| **Comment** | 영상에 달린 댓글 |
| **Settings** | 앱 설정. 현재 `DOWNLOAD_PATH` (영상 저장 경로) 키 사용 |
| **WatchProgress** | 사용자별 재생 위치 (`userId`+`mediaId` 기본키, `position`, `duration`, `completed`). 이어서 보기·카드 진행률에 사용 |
| **Favorite** | 사용자별 즐겨찾기 (`userId`+`mediaId` 기본키) |
| **Playlist** | 사용자의 재생목록 (`name`, `userId`) |
| **PlaylistItem** | 재생목록에 담긴 영상과 순서 (`playlistId`+`mediaId` 기본키, `position`) |
| **DownloadJob** | 다운로드 대기열 작업. `status`: QUEUED → RUNNING → DONE / FAILED / CANCELED, `progress`, `options`(인물·태그·메모·날짜·자막 JSON), 완료 시 `mediaId` |
| **MediaMarker** | 영상 구간 마커("킬링파트" 등)와 원본 챕터. `mediaId`, `kind`(`segment` 직접 저장한 구간 / `chapter` 받을 때 가져온 챕터), `label`, `startSec`, `endSec`. 영상이 지워지면 함께 삭제. `lib/media-markers.ts`가 기존 DB에 표와 `kind` 칸을 자동 생성(`prisma db push` 불필요) |
| **PersonProfile** | 인물 소개·프로필 표 (`personId` 기본키, `wikiUrl` 나무위키 주소, `summary`, `facts` JSON `[["본명","김나영"],…]`, `fetchedAt` 나무위키에서 가져온 시각). 인물이 지워지면 함께 삭제. `lib/person-profile.ts`가 기존 DB에 자동 생성 |
| **PersonPhoto** | 인물 사진첩(영상과 별도). `personId`, `userId`(올린 사람), `filePath`(`/media/person-photos/<인물id>/<사진id>.<확장자>`), 크기·분류·메모·촬영일·출처, `sha256`(인물별 중복 차단). 인물을 지우면 파일까지 삭제, 합치면 옮김. Prisma 스키마에는 없고 `lib/person-photos.ts`가 자동 생성하고 SQL로 읽음 |

`Person.profileImage`에는 인물 페이지에서 올린 프로필 사진 경로(`/media/persons/<인물id>-<시각>.jpg|png|webp`)가 들어갑니다. 사진은 `/api/persons/[id]/image`로 보여 주며, 인물을 지우면 사진 파일도 지우고, 합치면 합쳐지는 인물에 사진이 없을 때 넘겨줍니다.

### 핵심 관계 요약

- **User → Media**: 1명이 여러 영상 보유 (1:N)
- **Person → Media**: 1명이 여러 영상에 등장 (1:N)
- **Media ↔ Tag**: 영상 하나에 태그 여러 개, 태그 하나가 여러 영상에 (N:M) → MediaTag로 연결
- **Media → Comment**: 영상 하나에 댓글 여러 개 (1:N)
- **User → Comment**: 1명이 여러 댓글 작성 (1:N)
- **User ↔ Media (WatchProgress, Favorite)**: 사용자별 시청 위치·즐겨찾기 (N:M). 사용자나 영상이 지워지면 함께 삭제(Cascade)
- **User → Playlist → PlaylistItem → Media**: 재생목록은 본인만 보고 고칠 수 있음. 영상이 지워지면 목록에서도 빠짐

---

## 4. 폴더 구조

```
D:\Myproject\
│
├── app/                        ← Next.js App Router (페이지 + API)
│   ├── layout.tsx              ← 전체 공통 레이아웃 (Nav, 글꼴, 탭 제목 템플릿 "%s · Media Archive")
│   ├── globals.css             ← 디자인 시스템 (토큰 + 공통/화면별 스타일)
│   ├── page.tsx                ← 메인 페이지 (영상 목록)
│   ├── providers.tsx           ← 전역 상태 (세션, Toast)
│   ├── loading.tsx             ← 페이지 이동 중 스켈레톤
│   ├── error.tsx               ← 예기치 못한 오류 화면 (다시 시도). 화면 조각(JS·CSS)을 못 받은 오류면 다시 시도로 풀리지 않으므로 새로 고침(lib/chunk-reload.ts, 30초에 한 번까지만 자동)
│   ├── global-error.tsx        ← 레이아웃까지 실패했을 때 Next 기본 영어 화면 대신 보이는 한국어 화면 (새로 고침·홈으로, 스타일 파일 없이 바로 적은 스타일)
│   ├── not-found.tsx           ← 404 화면
│   ├── manifest.ts             ← 앱 설치 정보 (아이콘: public/icon-192.png·icon-512.png, app/apple-icon.png)
│   │
│   ├── add/page.tsx            ← 영상 추가 페이지 (+ layout.tsx: 탭 제목)
│   ├── play/[id]/page.tsx      ← 영상 재생 페이지 (+ loading.tsx). ?list=재생목록id 면 재생목록 순서로 이어 재생
│   ├── v/[id]/page.tsx         ← 영상만 보기 공유 화면 (?t=초). 메뉴 위를 덮어 영상·제목만, 로그인 없이 열리고 비밀·유튜브 영상은 찾을 수 없음. "이 장면 공유"에서 "영상만 나오게"를 고르면 이 주소(MEDIA_PUBLIC_URL 기준)
│   ├── shorts/page.tsx         ← 쇼츠 (영상만, 들어올 때마다 무작위 순서, ?person=인물id 면 그 인물만, 첫 구간 마커가 있으면 그 구간을 하이라이트로)
│   ├── persons/[id]/page.tsx   ← 인물 페이지 (프로필 사진·영상 수·조회 합계·즐겨찾기 수, 모두 재생·쇼츠로 보기, 영상 전체, 관리자는 사진 올리기·지우기)
│   ├── stats/page.tsx          ← 나의 리포트 (WatchProgress·즐겨찾기·재생목록 집계, 로그인 필요)
│   ├── edit/[id]/page.tsx      ← 영상 편집 페이지 (+ loading.tsx)
│   ├── downloads/page.tsx      ← 다운로드 대기열 (+ layout.tsx: 탭 제목)
│   ├── playlists/page.tsx      ← 내 재생목록 모음
│   ├── playlists/[id]/page.tsx ← 재생목록 상세 (순서 바꾸기·빼기·모두 재생)
│   ├── manage/page.tsx         ← 분류 관리 (인물·태그 이름 변경/합치기/삭제, 관리자 전용)
│   ├── login/page.tsx          ← 로그인 페이지 (+ layout.tsx: 탭 제목)
│   ├── register/page.tsx       ← 회원가입 페이지 (+ layout.tsx: 탭 제목)
│   ├── settings/page.tsx       ← 설정 페이지 (+ layout.tsx: 탭 제목)
│   │
│   └── api/                    ← REST API
│       ├── auth/
│       │   ├── login/          ← POST 로그인
│       │   ├── logout/         ← POST 로그아웃
│       │   ├── register/       ← POST 회원가입
│       │   └── session/        ← GET 현재 세션 조회
│       ├── media/
│       │   ├── route.ts        ← GET 목록, POST 다운로드 대기열에 추가
│       │   ├── metadata/       ← POST URL 미리보기 (제목·썸네일·길이·중복 여부)
│       │   ├── bulk/           ← POST 여러 영상 일괄 작업
│       │   └── [id]/
│       │       ├── route.ts    ← PATCH 수정, DELETE 삭제
│       │       ├── view/       ← POST 조회수 증가
│       │       ├── markers/    ← POST 구간 추가, [markerId]/ DELETE 구간 삭제 (등록자·관리자)
│       │       └── redownload/ ← POST 재다운로드
│       ├── downloads/          ← GET 대기열 목록, DELETE 끝난 작업 정리
│       │   └── [id]/           ← POST 다시 시도, DELETE 취소/목록에서 지우기
│       ├── progress/[mediaId]/ ← POST 재생 위치 저장, DELETE 이어보기에서 지우기
│       ├── visit/              ← POST 방문 기록(오늘 날짜·마지막 방문 시각), 이전 방문 시각 반환 → NEW 기준
│       ├── shorts-watch/[mediaId]/ ← POST 쇼츠로 본 시간(초)을 오늘 날짜에 더하기
│       ├── favorites/[mediaId]/← POST 즐겨찾기 켜기/끄기
│       ├── playlists/          ← GET·POST 재생목록
│       │   └── [id]/           ← PATCH 이름 변경, DELETE 삭제
│       │       └── items/      ← POST 추가, PUT 순서 변경, DELETE 빼기
│       ├── taxonomy/           ← GET 인물·태그 목록 (사용 횟수 포함, 자동완성용)
│       ├── persons/[id]/       ← PATCH 이름 변경·합치기, DELETE (관리자)
│       ├── persons/[id]/photos/ ← 인물 사진첩 (목록·저장·수정·삭제·대표 지정·네이버 검색·URL 추출·미리보기). 설계: docs/superpowers/specs/2026-12-30-person-photos-design.md
│       │   ├── image/          ← GET 프로필 사진, POST 올리기(JPG·PNG·WebP 5MB 이하), DELETE 지우기 (올리기·지우기는 관리자)
│       │   └── profile/        ← PUT 소개·프로필 표 저장(+ 가져온 사진), DELETE 지우기, fetch/ POST 나무위키에서 가져오기(저장 안 함) (관리자)
│       ├── tags/[id]/          ← PATCH 이름 변경·합치기, DELETE (관리자)
│       ├── library/
│       │   ├── storage/        ← GET 라이브러리 용량·디스크 남은 공간 (NAS가 끊긴 영상은 따로 셈)
│       │   ├── relocate/       ← POST 옛 저장 경로를 가리키는 영상 경로를 새 경로로 바꾸기 (관리자)
│       │   ├── refresh-info/   ← POST 비어 있는 길이·해상도·용량 채우기
│       │   ├── fetch-chapters/ ← GET 진행 상황 / POST 기존 영상 챕터 가져오기 시작
│       │   ├── export/         ← GET 라이브러리 JSON 내보내기
│       │   └── backup/         ← GET DB 파일 백업 (관리자)
│       ├── stream/             ← GET 영상/썸네일/자막 스트리밍
│       ├── comments/[mediaId]/ ← GET·POST 댓글
│       │   └── [commentId]/    ← DELETE 댓글 삭제
│       ├── settings/           ← GET·POST 앱 설정 (관리자, 바뀐 저장 경로는 실제로 써 보고 저장)
│       └── fs/                 ← GET 폴더 탐색 (다운로드 경로 설정용)
│
├── components/                 ← 재사용 UI 컴포넌트
│   ├── Nav.tsx                 ← 상단 네비게이션 바 (데스크톱: 홈·탐색·재생목록 + 프로필 메뉴(다운로드·분류 관리·설정·로그아웃), 모바일: 하단 탭 바 + "메뉴" 탭의 드로어, 다운로드 진행 배지·완료 알림)
│   ├── MediaGrid.tsx           ← 영상 카드 그리드 + 인물 스토리 + 검색/필터(필터 버튼으로 펼침)/즐겨찾기 + 여러 개 선택
│   ├── LibraryViewSheet.tsx    ← 휴대폰 보관함의 "보기" 버튼과 아래에서 올라오는 창 (보기 방식·카드 모양·크기·한 페이지 개수). PC는 MediaGrid가 한 줄로 그림
│   ├── MediaCard.tsx           ← 영상 카드 1개 (인물(누르면 인물 페이지)·짧은 제목 1줄·날짜/태그 한 줄, 길이·시청 진행률·즐겨찾기·NEW·선택 체크, "새로 추가한 영상" 줄은 showAdded로 "3일 전 추가". phoneShortTitle(바인더 보기)이면 휴대폰 폭에서 lib/featured-caption.ts shortCardTitle로 짧은 제목: 메모 "곡명:" → 직캠 제목의 따옴표 곡명 → 앞 날짜·'COMEBACK' 같은 따옴표 꼬리표를 떼고 [ … ]·|·#·⭐·@·" l " 뒤를 뗀 제목, 상세 창에는 전체 제목)
│   ├── BinderView.tsx          ← 보관함 "바인더 보기"(포토카드 바인더 3×3, 한 장 9개, 넘기기). 휴대폰 폭(640px 이하)에서는 카드 폭이 70px 남짓이라 i·나중에 볼 버튼을 사진 위 모서리(보이는 22px·누르는 32px)로 올리고 제목은 카드 폭 전체에 2줄
│   ├── PersonStories.tsx       ← 홈 상단 인물 줄 (프로필 사진, 없으면 최신 썸네일 동그라미, 새 영상이 있으면 링 강조, 누르면 인물 필터 + 결과 막대에 "인물 페이지" 링크, 마우스로 끌어 좌우 이동)
│   ├── PersonAvatar.tsx        ← 인물 동그라미 (프로필 사진 → 대체 이미지 → 이름 첫 글자)
│   ├── PersonPhotoGallery.tsx  ← 인물 페이지 사진 탭 (사진첩·크게 보기·웹 검색·URL·파일로 추가). 목록 상태는 PersonMediaShowcase가 들고 있음
│   ├── PersonPhotoEditor.tsx   ← 인물 페이지의 프로필 사진 바꾸기·지우기 (관리자)
│   ├── PersonProfile.tsx       ← 인물 페이지 소개·프로필 표 (관리자: 나무위키 주소로 가져오기 → 확인·수정 → 저장, 항목 추가·삭제, 정보 지우기)
│   ├── HomeHero.tsx            ← 홈 "오늘의 추천" 배너 (소리 없는 미리보기, 지금 보기·즐겨찾기)
│   ├── MediaRow.tsx            ← 홈 가로 줄 (최애 인물·즐겨찾기·많이 본·아직 안 본, 마우스로 끌어 좌우 이동)
│   ├── PreviewVideo.tsx        ← 소리 없는 미리보기 영상 (lib/highlight.ts 구간 반복, 720p 사본 먼저 시도하고 없으면 원본)
│   ├── ShortsFeed.tsx          ← 쇼츠 세로 피드 (↑↓·J/K·M 단축키는 키보드 버튼의 목록으로 안내, 스크롤 위치로 현재 영상 판단, 앞뒤 1개만 영상 로드, 720p 사본이 있으면 그것으로(서버가 `lowQuality` 표시만 넘김), 첫 구간 마커 또는 하이라이트 15초 후 자동 다음, 5초 넘게 보면 조회수 + 로그인 시 본 시간 서버 기록)
│   ├── ContinueWatching.tsx    ← 홈 "이어서 보기" 줄 (마우스로 끌어 좌우 이동)
│   ├── BulkActionBar.tsx       ← 선택한 영상 일괄 작업 막대 (태그·인물·재생목록·숨기기·시크릿 모드의 숨기기 해제·다시 받기·삭제). 숨김 변경 후 선택 해제, 목록 갱신 및 다른 탭에 개인정보 상태 변경 통지
│   ├── MediaTable.tsx          ← 홈 "표" 보기 (길이·해상도·용량·조회·추가일 머리글로 정렬, 여러 개 선택)
│   ├── FavoriteButton.tsx      ← 즐겨찾기 버튼 (카드용/재생 화면용)
│   ├── PersistentPlayer.tsx    ← 공통 재생 영역과 재생 화면의 위치 연결. 페이지 이동 시 같은 플레이어를 작은 창에 유지, 음성만 듣다가 다음 영상으로 넘어간 플레이어는 그 영상의 재생 화면이 key를 그대로 두고 이어받음(소리 유지), 쇼츠에서는 일시정지하고 숨김 변경 시 종료. 작은 창에 이전·다음 버튼 제공: 첫 곡의 이전은 마지막 곡, 마지막 곡의 다음은 첫 곡으로 이동하며 한 곡짜리 목록은 처음부터 다시 재생. 작은 창에서 곡이 끝나면 저장된 재생 방식에 따라 순차는 마지막 곡 뒤 첫 곡부터, 반복은 현재 곡, 랜덤은 목록을 다시 섞어 이어 재생하고 멈춤은 종료. 유튜브 링크 영상(ExternalMediaPlayer)도 같은 자리(PersistentYouTubeSlot)로 올려 작은 창에서 이어 재생하며, 작은 창 버튼은 돌아가기·이전·재생/일시정지·다음·닫기(내 파일 작은 창과 같음)이고, 끝나거나 이전/다음을 눌러도 화면은 옮기지 않음(이전=목록 앞, 처음이면 마지막 / 다음=목록 뒤, 마지막이면 처음, 랜덤이면 무작위). 대신 순차 재생이면 공통 플레이어가 /api/play-queue로 목록의 다음 영상(마지막이면 처음, 외부 사이트 페이지는 건너뜀)을 작은 창에 바로 올림(유튜브→유튜브·내 파일 모두). <video> 작은 창에서 다음이 유튜브여도 재생 화면으로 옮기지 않고 같은 방법으로 작은 창에서 바꿔 틂(onMiniLinkTarget). 대기열 항목에 youtubeUrl이 있음. 작은 창이 목록 정보만으로 만든 플레이어는 queueOnly라서, 그 영상의 재생 화면으로 돌아오면 같은 플레이어를 이어 쓰되 받은 가사·구간·챕터로 한 번 맞춤. 작은 창에서 영상이 바뀌어도 보던 화면은 위로 올리지 않고, 재생 화면 카운트다운 중에 다른 화면으로 가면 작은 창에서 바로 다음 영상으로 넘어감. 두 작은 창 모두 영상이 하나뿐인 목록(영상 1개인 가수의 앨범 등)에서는 다음·이전·끝난 뒤를 전체 목록 기준으로 넘김(lib/play-order.ts findQueueStep·isSingleItemList, 그 뒤로는 전체 목록을 따름). 링크로 전환할 때 내리는 clear()는 파일을 잡은 <video>만 내리고 유튜브 작은 창은 그대로 둠. 그 밖의 외부 사이트(원본 링크 안내)는 재생 페이지 안에 그대로 둠
│   ├── VideoPlayer.tsx         ← 영상 플레이어 (이어보기·앞뒤로 넘기기(10초·1분·10분 버튼: 좁은 화면·터치 기기에서 영상 아래 줄, 전체 화면에서는 기본 재생 막대 위에 겹쳐 만지면 보이고 3초 뒤 숨음 + 전체 화면 끝내기. 기본 전체 화면 버튼은 <video>만 키워 버튼이 가려지므로 controlsList="nofullscreen"으로 빼고 플레이어 틀로 전체 화면, 휴대폰에서 가로 영상이면 가로로 고정)·자막(툴바에서 끔·파일 자막·"한국어 (자동 번역)" 고르기, 자막을 켜면 자막 배경 진하기(진하게=브라우저 기본·보통 50%·연하게 25%·없음=글자 그림자, localStorage captionBg, .video-frame[data-caption-bg] ::cue), 등록자·ADMIN에게 "번역 자막 만들기" 버튼·진행률·멈춤·"번역 안 된 N줄 다시 번역", docs/auto-subtitles.md)·단축키·재생 속도·재생 순서(끝나면 멈춤·순차·반복·랜덤, localStorage 기억, 예전 자동 재생 끔→멈춤으로 이어받음. 랜덤은 재생 화면이 넘긴 목록(queue)에서 이 탭에서 아직 안 본 영상을 고르고 다 보면 다시 섞음, sessionStorage player-shuffle-played:목록쿼리. 화면 속 화면·다른 창을 보는 중에 끝나면 카운트다운·페이지 이동 없이 같은 <video>에서 다음 영상을 바로 틀어 PiP 창을 유지(진행 저장·조회수·랜덤 기록은 그 영상 기준, 이 페이지 자막·가사 트랙은 뗌, 720p로 보던 중이면 사본이 있을 때만 720p), PiP가 닫히고 탭이 보이면 그 영상 페이지로 이동(위치 저장 후). 다음이 유튜브라 페이지가 바뀌면 PC 크롬·엣지 문서 화면 속 화면 창은 닫지 않고 lib/doc-pip.ts에 4초 맡겨 유튜브 플레이어가 이어 받고, 반대로 유튜브가 맡겨 둔 창도 받아 이어 틂(작은 창 닫기 버튼으로 끝낼 때만 바로 닫음, 영상만 띄우는 기본 PiP는 넘길 수 없어 닫힘). Media Session nexttrack으로 PiP 창·OS 미디어 조작에 다음 버튼)·구간 재생·극장 모드(T)·화면 속 화면(I, 탭 전환 등으로 화면을 벗어나면 지원 브라우저에서 자동 전환: Media Session `enterpictureinpicture` + Safari `autopictureinpicture`), 화질(자동·원본·720p·480p, 자동 = 바깥 접속(사설 IP·localhost 아님)·데이터 절약 모드·30초 안에 2번 끊김·이 기기에서 열 수 없는 형식이면 720p, 720p로 바꾼 뒤에도 30초 안에 2번 끊기면(720p를 만들 수 없는 원본이면 원본에서 바로) 480p 사본을 그때 만들어 다 되면 480p("720p도 끊겨 480p로 바꿉니다"). 끊김으로 내린 단계(720p·480p)는 localStorage `player-auto-low`에 주소(host)별로 6시간 기억해 같은 주소로 다른 영상을 열어도 그 단계부터 틀고, 화질을 직접 고르면 지움. 480p를 직접 고르면 그때 만들기 시작하고 다 될 때까지 720p로 보다 바꿈(목록 글자: "480p · 고르면 만들기"·"480p 만드는 중"·"480p · 데이터 절약", 원본이 480p 이하·손님이면 숨김), 바꿀 때 위치·재생 상태 유지, 사본으로 재생 중이면 영상 왼쪽 위에 "720p"/"480p" 배지, 설정은 localStorage), 음성만 듣기(휴대폰 버튼 줄 "음성만" 알약·PC 툴바 "음성만 듣기", 로컬 영상만·손님은 소리 파일이 있을 때만. 켜면 소리 파일 `영상이름.audio.m4a`를 그때 만들고 5초마다 물어 다 되면 `q=audio`로 바꿈(그동안은 지금 화질), 화면은 음악 파일처럼 썸네일 + 왼쪽 위 "음성만 듣는 중"·"영상 보기", 켜고 끌 때 위치 유지, localStorage `player-prefs.audioOnly`로 다음 영상에도 이어짐. 듣는 동안 지금 곡과 다음 곡(바로 다음에 틀기 → 순차·랜덤 순서, 랜덤은 다음 곡을 미리 골라 둠)의 소리 파일을 통째로 받아 둠(`lib/audio-preload.ts`, 32MB·약 30분 이하만, 지금 곡은 받으며 바로 틀고 끊기면 받아 둔 것으로 바꿈, 다음 곡부터는 받아 둔 것으로 틂. 통신이 완전히 끊겨도 다음 곡까지 나옴). 끝나면 화면을 보고 있어도 5초 카운트다운 없이 같은 <video>에서 바로 이어 튼 뒤 그 영상 화면으로 옮김(`onHandoff`로 알리면 새 화면이 플레이어를 이어받아 소리가 끊기지 않음. 서버에 닿지 않으면 화면은 그대로 두고 5초마다 다시 확인: 끊긴 채 옮기면 Next가 브라우저 이동으로 바꿔 오류 화면이 되기 때문. 영상의 다음 화면 이동도 같음: `waitUntilOnline`·`pushWhenOnline`, 기다리는 사이 다른 영상을 고르거나 다시 틀면 취소, 저절로 넘어가던 것은 재생 순서를 바꾸거나 넘어가기를 취소해도 버림. 바로 다음에 틀기로 담은 영상은 실제로 옮길 때 목록에서 뺌). 재생 중 통신이 끊겨 오류가 나면 "통신이 끊겼습니다" 안내를 띄우고 3초마다 확인해 연결되면 멈춘 곳부터 자동으로 이어 틂(`PlaybackRecovery.tsx` `probeWhenOnline`, 영상·음성 공통). 오류 없이 조용히 끊긴 경우는 멈춘 채 10초 동안 더 받은 것이 없으면 같은 길로 다시 불러옴(`watchSilentStall`, 같은 곳에서 또 멈추면 20·40·80초로 늘림. 확인하는 사이 연결이 스스로 되살아나 다시 받고 있으면 불러오지 않고 이어 틂), 위치 저장은 8초까지만 답을 기다림(쌓이면 브라우저의 서버당 연결 6개를 다 차지함). 아직 없으면 2초마다 물으며 최대 30초 기다리고(`lib/audio-copy-request.ts`) "다음 영상 소리 파일을 만드는 중입니다" 안내, 그사이 다른 영상을 고르면 먼저 넘어가기는 버림, 만들 수 없는 영상이면 화질 규칙대로 영상. 듣던 중 끊기면 같은 소리 파일을 듣던 위치부터 다시 불러오고(통신이 끊긴 동안은 연결될 때까지 3초마다 확인, 영상은 있는데 소리 파일만 안 열리면 2번), 그래도 안 되면 재생 복구 안내 또는 영상으로 돌아감. 잠금 화면·알림창(Media Session)에 제목·인물·썸네일), 순서에 섞인 유튜브·외부 페이지 영상 건너뛰기(음성만 듣는 중이거나 화면 밖(화면 꺼짐·다른 앱·영상만 띄운 화면 속 화면)이면 다음·이전·랜덤·끝난 뒤 넘어가기와 81개 너머 구간에서 그 영상을 건너뛰고 다음 저장 영상으로. 링크 영상은 페이지를 바꿔야 해 화면 밖에서는 유튜브가 재생을 막아 멈추고 화면 속 화면 창이 닫히기 때문. 화면을 보고 있으면 지금처럼 섞어 틀고, PC 작은 창을 화면 속 화면 창으로 띄운 경우는 그 창에서 유튜브로 바꿔 트므로 건너뛰지 않음))
│   ├── useAutoSubtitles.ts     ← (클라이언트) 자동 번역 자막: 스크립트 TextTrack(ko-auto)에 번역 줄을 4초마다 `?after=seq`로 받아 넣음, 시작·멈춤, 플레이어가 다른 영상을 이어받으면 비우고 새로 받음
│   ├── PlaylistPanel.tsx       ← 재생 화면 재생목록 패널 (재생목록으로 재생 중일 때, 지금 영상 강조)
│   ├── CollapsibleText.tsx     ← 긴 글 접기 (3줄 또는 180자 넘으면 "더보기/접기", 재생 화면 메모)
│   ├── SegmentMarkers.tsx      ← 재생 화면 구간 목록 (누르면 그 구간만 재생 후 멈춤, 등록자·관리자는 "여기서 구간 시작 → 여기까지 → 이름" 으로 추가·삭제. 위치는 장면 막대에 표시)
│   ├── SceneBar.tsx            ← 플레이어 아래 장면 막대 (챕터 칸·구간 강조·지금 위치, 마우스를 올리면 장면 이미지·시각·챕터 이름, 누르면 이동. 내 파일 영상에서는 마우스로 누른 뒤 ↑/↓를 음량 단축키에 넘김, Tab으로 옮겨 오면 5초씩 이동)
│   ├── ShortcutList.tsx        ← 단축키 목록(키 | 기능 두 열). 재생 화면·쇼츠의 단축키 버튼 툴팁과 눌러서 펼친 목록이 함께 씀. 단축키를 받아도 되는 곳인지는 `lib/shortcut-target.ts`가 판단(글자 입력·대화 상자·조합 키는 막고, 선택 상자는 Tab으로 옮겨 온 때만 막음)
│   ├── ChapterList.tsx         ← 재생 화면 챕터 칩 (누르면 그 시각부터 계속 재생, 등록자·관리자는 지우기)
│   ├── SceneMatchLink.tsx      ← 홈 검색어가 구간·챕터 이름과 맞으면 카드·표에 "그 장면부터 재생"(?t=초) 링크
│   ├── AddToPlaylist.tsx       ← 재생 화면의 "재생목록에 저장" 모달
│   ├── PlaylistLibrary.tsx     ← 재생목록 모음 화면
│   ├── PlaylistEditor.tsx      ← 재생목록 상세 화면
│   ├── DownloadList.tsx        ← 다운로드 대기열 목록 (받는 중 → 대기(받을 순서, 맨 앞으로) → 끝난 작업, 진행률·취소·다시 시도)
│   ├── TaxonomyManager.tsx     ← 분류 관리 화면
│   ├── LibraryTools.tsx        ← 설정 화면의 저장 공간·라이브러리 도구 (영상 정보 새로고침, 챕터 가져오기 진행 표시, 내보내기)
│   ├── SettingsNav.tsx         ← 설정 화면 바로 가기 (넓은 화면은 왼쪽 메뉴, 좁은 화면은 위에 붙는 한 줄, 지금 항목 표시, 주소의 #항목에 자리 맞춤)
│   ├── LocalImportTools.tsx    ← 설정 화면 맨 아래 두 카드, 폴더를 한 번 읽은 결과(`GET /api/library/import?path=`)를 함께 씀: "NAS에서 새 영상 가져오기"(NAS·저장 폴더에 직접 올리거나 다른 PC의 서버가 받은 영상 등록, 새 영상·이미 있는 영상(중복 파일: 등록된 영상과 크기가 같은 다른 이름 파일, 같은 영상을 두 번 받아 작업 번호만 다른 경우)·이미 등록 개수, 이미 등록·중복 파일은 기본 숨김이고 "새 영상 N개 선택"에도 안 넣음(보기를 켜면 직접 체크해 가져올 수 있고 가져올 때 내용 비교. 내용 지문 SHA-256은 파일 전체를 읽어야 해 크기가 같은 등록 영상이 있을 때만 계산하고, 새 영상은 앞부분 영상 정보만 읽어 바로 등록), 50개씩 선택해 가져온 뒤 "오늘 추가한 영상 보기"(`/?days=1`), 원본 링크가 빈 가져온 영상이 있으면 "N개 정보 채우기"(`GET /api/library/import?info=1` 개수, `POST action:"fill-info"`)) · "옮긴 영상 다시 연결"(등록된 영상의 옮긴 파일을 찾아 연결)
│   ├── TagSuggestions.tsx      ← 태그 입력 자동완성 칩
│   ├── PersonOptions.tsx       ← 인물 입력 자동완성 (datalist)
│   ├── LoginRequired.tsx       ← 로그인 필요 안내
│   ├── SaveMediaAs.tsx         ← 재생 화면 정보 탭의 "기기에 저장": 720p 사본·480p 사본(만들어 둔 영상만 줄이 보임)·원본 중 고르기(크기 표시, 사본 있으면 720p 먼저, 원본이 720p 이하면 원본만), 파일 이름은 "파일 이름 바꾸기"로 펼침
│   ├── EditMediaForm.tsx       ← 영상 수정 폼
│   ├── RecordedDateField.tsx   ← 영상 추가·수정 화면의 촬영/공개 날짜 칸 (1900년~오늘이 아니면 칸 아래 안내, 검사는 lib/local-date.ts)
│   ├── CommentSection.tsx      ← 댓글 영역
│   ├── ViewCounter.tsx         ← 조회수 카운터 (세션당 1회)
│   ├── Toast.tsx               ← 알림 팝업
│   └── Icon.tsx                ← SVG 아이콘 모음
│
├── lib/                        ← 공통 라이브러리
│   ├── prisma.ts               ← DB 클라이언트 (싱글톤)
│   ├── session.ts              ← JWT 로그인/세션 관리
│   ├── api-auth.ts             ← API 공용 인증 헬퍼 (getSessionUser, 401/403/404 응답, 수정 권한)
│   ├── downloader.ts           ← yt-dlp·ffmpeg 영상 다운로드 (진행률·취소·자막·원본 챕터), 챕터만 다시 읽기(fetchChapters). 저장 폴더가 NAS 공유 폴더면 만들지 않고 닿지 않을 때 StorageUnavailableError (로컬 폴더는 없으면 만듦)
│   ├── download-queue.ts       ← 다운로드 대기열 실행기 (한 번에 1개, 추가 시각 순, 서버 시작 시 재개, 일시정지(메모리)·맨 앞으로, options.replaceMediaId면 기존 영상 파일 바꾸기). 저장 폴더(NAS)에 닿지 않으면 작업을 실패시키지 않고 대기에 둔 채 루프를 빠져나와 60초 뒤 다시 시도(queueStorageProblem)
│   ├── download-errors.ts      ← 다운로드 오류 → 한국어 안내 문구
│   ├── media-db.ts             ← 인물·태그 이름 정리/연결, 중복 영상 찾기, 영상 저장 트랜잭션, 다시 받은 파일로 바꾸기(replaceMediaFile)
│   ├── media-files.ts          ← 저장 경로 해석, 자막 파일 찾기, 탐색 미리보기 경로(`영상이름.preview.jpg`)·720p·480p 사본 경로(`영상이름.720p.mp4`·`영상이름.480p.mp4`)·음성만 듣기 소리 파일 경로(`영상이름.audio.m4a`, 사본 전부는 mediaCopyPaths, 폴더에서 영상을 찾을 때 빼는 이름 규칙 MEDIA_COPY_FILE, 만드는 중인 `.part-PC이름` 임시 파일 포함)·사본·미리보기·자동 자막 상태의 임시 파일 이름 `partPath`(PC 이름을 붙여 두 PC의 서버가 같은 NAS에서 같은 영상의 사본을 동시에 만들어도 겹치지 않음)·`publishPart`(다 만든 뒤 다른 서버가 먼저 만들었으면 덮어쓰지 않고 내 임시 파일을 버림)·자동 번역 상태·자막 경로(`영상이름.auto-subtitles.json`·`영상이름.ko-auto.vtt`), 영상 파일 삭제(자막·미리보기·720p·480p·소리 사본·자동 번역 파일 포함, 다시 받을 때도 두 파생 파일 삭제), 인물 사진 폴더(public/media/persons)·삭제, DB 파일 위치
│   ├── import-info.ts          ← (서버) NAS에서 가져온 영상 정보 채우기, 순서: ①정보 파일(`영상이름.info.json`, 받은 서버가 남긴 인물·태그·메모·시크릿 그대로) → ②보관함에서 배우기(learnFromLibrary: 비어 있는 인물·태그만, 정리된 영상 제목 낱말이 2개 이상·80% 이상 같은 인물·태그를 가리킬 때, 흔한 영어 낱말 제외, 인물·태그 이름은 띄어쓰기 무시, 이름이 여럿 걸리면 배운 하나만, 더 긴 태그 안의 짧은 태그는 뺌) → ③파일 이름(`올린날짜_제목_화질_유튜브id_작업번호` → 원본 링크·제목·날짜, parseArchivedName). importInfoFor(가져올 때)·fillImportedInfo("N개 다시 채우기": 가져온 표시 Settings `IMPORTED:id` 값 tried/tried-info가 있거나 예전 것은 원본 링크가 비었거나 `/media/파일이름.jpg` 썸네일, 원본 링크·인물·태그 중 빈 것이 있고, tried면 그 뒤 정보 파일이 생겼을 때만; 고친 제목·이미 넣은 값은 그대로, 정보 파일이 시크릿이면 숨김으로)·countFillableMedia. 유튜브 제목(고치지 않은 제목만)·썸네일(i.ytimg maxres→hq를 `/media/파일이름.jpg`, 실패하면 비워 카드가 영상 장면 표지)은 작업 센터 "영상 정보 채우기 (N개)"로 하나씩(queueOnlineInfo)
│   ├── media-info-file.ts      ← (서버) 같이 쓰기(SHARED_STORAGE) 중 영상 옆 정보 파일 `영상이름.info.json` {version:1, hidden, title, sourceUrl, recordedAt, person, tags, memo} (시크릿은 hidden·person만). refreshInfoFiles: 받기(createMediaWithRelations)·다시 받기·수정(PATCH)·숨기기·일괄 숨기기/태그/인물 뒤에 다시 씀(실패해도 저장은 막지 않음, 임시 파일 partPath+임의 값 뒤 이름 바꾸기). 일괄 작업이 NAS에 몰리지 않게 서버 전체에서 한 줄로 하나씩 쓰고, 쓰기 직전에 DB를 다시 읽어 마지막 상태를 남김. writeMissingInfoFiles: 설정 "NAS에 정보 파일 남기기"(이미 있거나 영상 파일이 없으면 건너뜀). readInfoFile: 다른 서버가 쓴 값을 하나씩 확인해 읽음. 영상 영구 삭제 때 mediaDeletionPaths에 포함
│   ├── media-storage.ts        ← 저장 폴더 연결 확인. 끊긴 네트워크 경로에 동기 fs 호출을 하면 서버 전체가 수십 초 멈추므로 NAS 공유 경로(isNetworkPath)만 비동기로 10초까지 확인하고 20초 기억(isFolderReachable), 새 영상 받을 폴더(downloadDirectory), 설정 저장 전 쓰기 검사(writableFolderProblem, 10초 제한, NAS가 UNKNOWN으로 거절하면 로그인 안내), 파일 짧게 확인(fileExistsSoon). 폴더 목록 읽기는 따로 30초까지 기다림(probeListing, `filesystem-probe.ts` LIST_TIMEOUT_MS: NAS 공유 폴더에 파일이 수백 개면 4~5초 걸려 예전 3초 한도로는 새 영상 가져오기·휴지통 폴더 확인이 늘 실패했음)
│   ├── media-relocate.ts       ← NAS 주소 변경 등으로 저장 경로가 바뀌었을 때 DB의 영상·썸네일 경로 앞부분을 새 경로로 바꿈 (대소문자 무시·폴더 경계 기준, 숨김·휴지통 포함, 미리 세기 때 새 경로에서 5개까지 실제 파일 확인, 적용 전 DB 백업, 파일은 옮기지 않음). findRelocatableSources: 이전 경로 후보. NAS 경로는 공유 폴더(하위 폴더째 옮긴 경우)와 파일이 든 폴더(그 폴더만 옮긴 경우)를 둘 다 줌
│   ├── media-probe.ts          ← ffmpeg로 길이·해상도, 파일 크기 읽기 (25초 넘게 답이 없으면 그때까지 읽은 값으로 끝냄)
│   ├── media-filter.ts         ← 검색·필터·정렬 (URL 쿼리 ↔ 필터, 목록·재생 화면 공용). 검색 문법(모두 포함·a|b·-빼기·"구절", 제목·인물·태그·메모·구간·챕터 이름), 맞은 장면 고르기(findMatchedMarker), 시청 상태 필터(?watched=), 해상도 필터(?res= sd·fhd·qhd·uhd), 정렬 12가지(추가·조회·날짜·길이·용량·해상도 × 오름·내림)
│   ├── library-data.ts         ← 사용자별 즐겨찾기·재생 위치 조회, 이어보기 판단, 시청 상태(안 본·보는 중·다 본)
│   ├── similar-media.ts        ← 재생 화면 "비슷한 영상" 고르기 (같은 인물 3점 + 겹치는 태그 1점, 다 본 영상 제외, 최대 8개)
│   ├── saved-filters.ts        ← (클라이언트) 홈 "현재 조건 저장" — 이름 + 쿼리스트링을 localStorage에 (최대 12개, 다른 탭과 동기화)
│   ├── library-view.ts         ← (클라이언트) 홈 보기 방식(격자·목록·표)·격자 크기·한 번에 보일 개수(24·48·96)를 localStorage에
│   ├── home-feed.ts            ← 홈 추천 배너·가로 줄 구성 (서버, 날짜별 고정 순서, 최애 인물 = 즐겨찾기 2점 + 본 영상 1점)
│   ├── use-media-query.ts      ← (클라이언트) 미디어 쿼리 구독 (미리보기 허용: 마우스 기기·움직임 줄이기 꺼짐)
│   ├── use-drag-scroll.ts      ← (클라이언트) 가로 줄 마우스 끌기 스크롤 (인물 스토리·가로 줄·이어서 보기 공용, 끈 직후 클릭 무시)
│   ├── chunk-reload.ts         ← (클라이언트) 화면 조각 불러오기 실패 판별(isChunkLoadError)과 자동 새로 고침(30초에 한 번, sessionStorage 기록, 저장소를 못 쓰면 하지 않음). 네트워크가 잠깐 끊기거나 서버를 새로 빌드한 뒤 조각 하나를 못 받으면 Next 실행기가 그 실패를 기억해 다시 시도·뒤로 가기까지 계속 실패하기 때문
│   ├── popup-focus.ts          ← (클라이언트) 팝업 키보드 포커스. useReturnFocus: 연 버튼을 렌더 중에 기억했다가(팝업 안 autoFocus보다 먼저) 닫혀 포커스가 body로 빠졌을 때만 그 버튼으로 돌려줌. nextMenuIndex: 메뉴 ↑/↓/Home/End. body 끝에 붙는 테마 빠른 전환·재생 화면 더보기 메뉴는 Tab으로 닿지 않으므로 열리면 안으로 포커스를 옮기고 Tab으로 벗어나면 닫음. 재생목록 저장·링크로 전환 확인·파일 선택 창도 닫히면 연 버튼으로 돌아감
│   ├── playlists.ts            ← 재생목록 이름 정리, 본인 재생목록 확인, 끝에 추가
│   ├── use-downloads.ts        ← (클라이언트) 대기열 폴링 공유 저장소, 완료 알림
│   ├── use-new-since.ts        ← (클라이언트) Nav가 앱을 열 때 POST /api/visit → NEW 기준 시각(탭 세션 동안 고정). 비로그인은 localStorage
│   ├── user-activity.ts        ← (서버) 방문·쇼츠 기록 표 자동 생성(LastVisit·VisitDay·ShortsWatch), 연속 방문·쇼츠 이번 주 집계
│   ├── count-view.ts           ← (클라이언트) 조회수 +1, 탭 세션당 영상별 1회 (ViewCounter·쇼츠 공용)
│   ├── highlight.ts            ← 하이라이트 구간 (길이 20% 지점부터 15초, 미리보기·쇼츠 공용. 쇼츠는 첫 구간 마커 우선)
│   ├── media-markers.ts        ← (서버) MediaMarker 표·kind 칸 자동 생성, 영상별 구간·챕터 조회, 첫 구간(쇼츠, 챕터 제외), 홈 검색용 이름 목록, 구간 제한(20개·1초~5분·이름 30자), yt-dlp 챕터 읽기(parseChapters, 100개·이름 100자)·통째로 바꾸기(saveChapters)
│   ├── media-preview.ts        ← (서버) 탐색 미리보기: 장면 160×90을 10×10장 이어 붙인 JPG(간격 = 길이/100, 최소 2초). 처음 재생할 때 ffmpeg(키프레임만)로 한 번에 하나씩 만들고, 실패한 영상은 서버 재시작 전까지 다시 시도하지 않음
│   ├── media-transcode.ts      ← (서버) 밖에서 볼 720p H.264 사본(`영상이름.720p.mp4`, 품질 맞춤(cq 23)·상한 3M·AAC 128k 스테레오·faststart)과 필요할 때만 만드는 480p 사본(`영상이름.480p.mp4`, 품질 맞춤(cq 26)·상한 1M·AAC 96k, 720p 사본이 있으면 그것을 줄임. 움직임이 많으면 상한까지 차므로 상한이 곧 필요한 회선 속도, H.264 원본은 원본 속도의 85%까지). 720p는 처음 재생할 때, 480p는 플레이어가 요청할 때(직접 고름·720p도 끊김) 한 번에 하나씩 만듦: 그래픽카드 풀기+만들기(CUDA·NVENC) → 그래픽카드 만들기만 → CPU(libx264) 순으로 시도, 낮은 우선순위로 실행. 이미 720p 이하 H.264 mp4는 720p를, 480p 이하 원본은 480p를 만들지 않음. 실패·불필요한 영상은 서버 재시작 전까지 다시 시도하지 않음. 음성만 듣기 소리 파일(`영상이름.audio.m4a`)은 켤 때만 만들되 화질 변환 대기열과 따로 줄을 섬(audioChain·작업 센터는 observeWork, 몇 초짜리라 몇 분 걸리는 720p 변환 뒤에 밀리면 화면 끈 채 다음 영상으로 넘어갈 때 소리 파일이 없어 끊기기 때문, 대기 한도 10개도 줄마다 따로): 720p 사본이 있으면 그 소리를, 없으면 원본 소리를 쓰고 AAC면 그대로 복사·아니면 AAC 128k 스테레오로 바꿈, 소리 없는 영상은 만들지 않음 (작업 센터 다시 시도는 `transcode:id`·`transcode:id:480`·`transcode:id:audio`). 만들 필요 없음·실패 기록은 영상 경로별로 두고, 파일이 바뀌거나 링크로 바뀌면 invalidateTranscodeState로 지움. 대기 10개가 차면 "busy"
│   ├── chapter-backfill.ts     ← (서버) 기존 영상 챕터 가져오기: 챕터 없고 원본 주소 있는 영상을 하나씩 yt-dlp 정보만 읽어 저장(서버 메모리 진행 상황, 이번 실행 중 확인한 영상은 다시 안 봄)
│   ├── person-photos.ts        ← (서버) PersonPhoto 표 자동 생성, 사진 저장·목록·수정·삭제, 볼 권한 확인(`listVisiblePersonPhotos`), 줄이기 한도(15MB·2억 화소)
│   ├── person-photo-sources.ts ← (서버) 네이버 이미지 검색(15분 캐시), 웹페이지에서 사진 찾기, 내부 주소를 막고 외부 사진 받기
│   ├── person-photo-shared.ts  ← 사진 분류·주소·저장 결과 안내 문구 (화면·서버 공용)
│   ├── person-profile.ts       ← (서버) PersonProfile 표 자동 생성, 인물 소개·그룹 멤버 조회, 항목 형식 검사(30개·라벨 30자·값 300자). 멤버는 최대 50명, 이름·생년월일·국적·포지션·나무위키 링크를 저장. facts JSON의 기존 배열과 확장 { facts, members }를 모두 읽어 DB 구조 변경 없이 유지
│   ├── outfit-analysis.ts      ← (서버) 무대 착장 자동 입력: Gemini로 설명·검색어(영상 제목·인물·날짜 포함, 브랜드는 추측하지 않음), 출처 문서에서 근거 문장 추출, (결제 후 GEMINI_SEARCH_GROUNDING=on) Google 검색 그라운딩, Vision 이미지 출처 검색. 자세한 규칙은 docs/outfits.md
│   ├── outfit-search.ts        ← (서버) 착장 출처 찾기·확인: 영상 문맥(인물 분리·제목 날짜), 네이버 블로그·뉴스 검색, 문서 읽기(내부·사설 주소와 그리로 넘겨주기 차단, 2MB·8초, EUC-KR), 근거 확인(문장이 문서에 그대로 + 문장에 브랜드 + 문장 근처 300자 안에 인물 + 문서에 행사/날짜일 때만 확인됨)
│   ├── audio-copy-request.ts   ← (클라이언트) 음성만 듣기 소리 파일 요청: 통신 실패·서버 오류·NAS 응답 없음(retry)과 만들 수 없는 영상(unavailable)을 파일이 없는 영상(missing)을 나누고, 다음 영상으로 넘어갈 때 최대 30초 기다림
│   ├── audio-preload.ts        ← (클라이언트) 음성만 듣기 소리 파일 통째로 받아 두기: 지금 곡 → 다음 3곡 차례로, 끊기면 받은 데부터 이어 받음(Range), 15초 동안 안 오면 다시 연결, 지난 곡은 버림, 파일이 없는 영상은 알려 재생 순서에서 빼게 함. 서버에 닿는지 확인(serverReachable)
│   ├── media-session-hold.ts   ← (클라이언트) 네비 안내 등으로 화면 뒤에서 잠깐 멈춰도 최대 1분 "재생 중"으로 알려, 안드로이드 크롬이 뒤에서 소리 낼 권한을 놓지 않게 함. 이 앱에서 멈춘 것(단추·잠금 화면·취침 타이머)은 바로 풂. 화면 뒤에서 다음 곡을 못 받아 뒀거나 다시 연결하는 동안에는 무음을 최대 10분 틀어(playSilence) 안드로이드가 크롬의 통신을 막고 얼리지 않게 함
│   ├── auto-subtitles.ts       ← (서버) 자동 번역 자막: 지금 위치부터 2분 구간씩 ffmpeg → whisper.cpp(그래픽카드, WHISPER_DIR) 받아쓰기 → Gemini Flash-Lite 한국어 번역(첫 30줄, 이후 150줄씩, 막히면 반으로 나눠 다시 보냄, 다 만든 뒤 번역 안 된 줄만 다시 번역), 한 번에 한 영상, 상태 파일로 이어 만들기. 자세한 규칙은 docs/auto-subtitles.md
│   ├── mhtml.ts                ← (브라우저·서버 공용) 휴대폰 "페이지 다운로드"로 저장한 .mht/.mhtml(메일 형식으로 HTML·그림을 묶은 파일)에서 첫 HTML 부분을 꺼내 quoted-printable·base64를 원래 글자로 되돌림(isMhtml, extractHtmlFromMhtml). 인물 정보의 나무위키 파일 선택(PersonProfile)이 .mht는 30MB까지 받아 꺼낸 HTML(5MB까지)만 서버로 보냄. Chrome이 저장할 때 <noscript>를 빼므로 MHT에서는 표 안 사진 대신 og:image를 씀
│   ├── namu-wiki.ts            ← (서버) 나무위키 문서 읽기: "개요" 문단, 프로필 표(<strong>라벨</strong> 칸 + 값 칸, rowspan 이어 붙이기, 본명·출생·신체·소속사 등 알려진 프로필 라벨이 가장 많은 표를 고름 — 문서 위쪽 "관련 문서" 틀 제외, 글자 없는 값은 뺌), 대표 사진 주소(표 안 사진 앞쪽 3개(국기 제외) → og:image 순으로 실제로 받아 보고 JPG·PNG·WebP인 첫 사진 — 그룹 문서의 SVG 로고는 건너뜀). 클래스 이름은 자주 바뀌어 쓰지 않음. namu.wiki·i.namu.wiki 주소만 요청
│   ├── use-taxonomy.ts         ← (클라이언트) 인물·태그 목록 공유 캐시
│   ├── missav-resolver.ts      ← 헤드리스 브라우저로 특정 사이트의 실제 스트림(m3u8) 주소 추출
│   ├── media-form.ts           ← 화질 옵션 목록, 태그 입력 파싱 (추가·수정 화면 공용)
│   ├── media-url.ts            ← 썸네일·인물 사진 표시 주소 계산(외부 썸네일은 그 주소 그대로, Bilibili만 `/api/stream?type=thumb`을 거침: Referer가 붙으면 403이라 `next.config.ts`가 이 주소에만 `Referrer-Policy: no-referrer`를 붙임), YouTube 영상 ID 추출, 같은 영상 판정 `sameVideoUrl`(중복 등록·받는 중 검사 공통: YouTube는 영상 ID, Bilibili는 언어 경로를 뺀 주소, 나머지는 같은 주소)
│   ├── format-media.ts         ← 길이("3:05")·해상도("1080p")·추가 시각("3일 전 추가") 표시 형식
│   ├── format-file-size.ts     ← 바이트 → 읽기 쉬운 용량 문자열
│   ├── local-date.ts           ← 로컬 시간 기준 YYYY-MM-DD, 촬영일 범위 검사 recordedDateError(1900년~오늘, 화면·API·정보 파일 공용)
│   └── fetch-polyfill.ts       ← 서버사이드 fetch 폴리필
│
├── instrumentation.ts          ← 서버 시작 시 다운로드 대기열 재개 (멈춘 RUNNING 작업 → QUEUED)
│
├── prisma/
│   ├── schema.prisma           ← DB 스키마 정의
│   └── dev.db                  ← SQLite DB 파일 (실제 데이터)
│
├── public/
│   └── media/                  ← 다운로드된 영상·썸네일 파일
│
├── scripts/
│   └── make-package.ps1        ← 포터블 ZIP 패키징 스크립트
│
└── docs/                       ← 이 문서들
```

---

## 5. API 전체 목록

| Method | 경로 | 기능 | 인증 필요 |
|--------|------|------|-----------|
| POST | `/api/auth/register` | 회원가입 (첫 계정 = ADMIN). 첫 계정 판정·중복 확인·저장을 한 트랜잭션으로 | ✗ |
| POST | `/api/auth/login` | 로그인, JWT 쿠키 발급 | ✗ |
| POST | `/api/auth/logout` | 로그아웃, 쿠키 삭제 | ✗ |
| GET | `/api/auth/session` | 현재 로그인 정보 반환 | ✗ |
| GET | `/api/media` | 전체 영상 목록 | ✗ |
| POST | `/api/media` | 다운로드 대기열에 추가 (202 `{job}`). 이미 저장됐거나 대기 중인 링크는 409 | ✓ |
| PATCH | `/api/media/[id]` | 영상 정보 수정 | ✓ (본인/ADMIN) |
| DELETE | `/api/media/[id]` | 영상 + 파일(자막 포함) 삭제 | ✓ (본인/ADMIN) |
| POST | `/api/media/bulk` | 일괄 작업 `{ids, action: addTags·setPerson·addToPlaylist·hide·unhide·redownload·delete, value}` → `{applied, skipped}` (수정 권한 있는 영상만). `hide`·`unhide`는 현재 접근 가능한 영상의 숨김 상태만 변경하고 실제 변경 개수를 반환. `redownload`는 value가 화질(오디오 제외, 모르면 best)이고, 원본 주소가 있고 같은 주소가 대기 중이 아닌 영상만 `options.replaceMediaId`로 대기열에 넣음 | ✓ |
| POST | `/api/media/metadata` | URL 미리보기 (제목·썸네일·길이, 이미 저장된 영상이면 `duplicate`) | ✗ |
| POST | `/api/media/[id]/redownload` | 재다운로드 (길이·해상도·용량 갱신, `replaceMediaFile` 공용) | ✗ (보안 작업 보류 중) |
| POST | `/api/media/[id]/view` | 조회수 +1 | ✗ |
| POST | `/api/media/[id]/markers` | 구간 추가 `{label, startSec, endSec}` (이름 없으면 "킬링파트", 1초~5분, 영상 길이 이내, 영상마다 구간 20개까지 — 챕터는 세지 않음) | ✓ (등록자·ADMIN) |
| DELETE | `/api/media/[id]/markers/[markerId]` | 구간·챕터 삭제 | ✓ (등록자·ADMIN) |
| POST | `/api/media/[id]/preview` | 탐색 미리보기가 없으면 만들기 시작 → `{status: ready·pending·unavailable}` (재생 화면이 처음 열 때 부름) | ✗ (볼 수 있는 영상만) |
| POST | `/api/media/[id]/low-quality` | 720p 사본(`?height=480`이면 480p, `?audio=1`이면 음성만 듣기 소리 파일)이 없으면 만들기 시작 → `{status: ready·pending·unavailable, temporary?}` (temporary = NAS가 잠깐 응답하지 않거나 만들기 대기가 꽉 찬 것이라 다시 물어보면 됨. 720p는 재생 화면이 처음 열 때, 480p·소리 파일은 필요할 때 부르고, pending이면 20초(소리 파일은 5초)마다 다시 물음. 이미 720p 이하 H.264 mp4(480p는 480p 이하 원본, 소리 파일은 소리 없는 영상)·음악 파일·실패한 영상은 unavailable) | ✗ (볼 수 있는 영상만) |
| GET | `/api/media/[id]/auto-subtitles?after=seq` | 자동 번역 자막 상태·새 번역 줄 `{status, progress, notice, lang, lastSeq, cues}` | ✗ (볼 수 있는 영상만) |
| POST | `/api/media/[id]/auto-subtitles` | `{startSec}` 위치부터 자동 번역 자막 만들기(이미 만든 구간 건너뜀) | ✓ (등록자·ADMIN) |
| DELETE | `/api/media/[id]/auto-subtitles` | 자동 번역 자막 만들기 멈춤 | ✓ (등록자·ADMIN) |
| GET | `/api/downloads` | 최근 대기열 작업 50개 + 진행 중 개수 + 일시정지 여부 + 저장 폴더(NAS) 연결 대기 이유 `{jobs, active, paused, storageProblem}` | ✓ |
| PATCH | `/api/downloads` | 대기열 일시정지·다시 시작 `{paused}` (지금 받는 작업은 끝까지, 서버 재시작 시 풀림) | ✓ |
| DELETE | `/api/downloads` | 끝난 작업 목록에서 정리 | ✓ |
| POST | `/api/downloads/[id]` | 실패·취소된 작업 다시 시도. 같은 영상이 이미 대기열에 있으면 409 | ✓ |
| PATCH | `/api/downloads/[id]` | 대기 중인 작업을 맨 앞으로 (대기 중이 아니면 400) | ✓ |
| DELETE | `/api/downloads/[id]` | 진행 중이면 취소, 끝났으면 목록에서 지우기 | ✓ |
| POST | `/api/progress/[mediaId]` | 재생 위치 저장 `{position, duration}` (sendBeacon용 text 본문 허용) | ✓ |
| PUT | `/api/progress/[mediaId]` | 다 본 영상으로 직접 표시 (카드 "다 봄" 버튼) | ✓ |
| DELETE | `/api/progress/[mediaId]` | 이어서 보기에서 지우기 · 안 본 영상으로 되돌리기 | ✓ |
| POST | `/api/favorites/[mediaId]` | 즐겨찾기 켜기/끄기 → `{favorite}` | ✓ |
| GET | `/api/playlists` | 내 재생목록 (`?mediaId=`면 포함 여부 `contains`) | ✓ |
| POST | `/api/playlists` | 이름만으로 빈 재생목록 만들기 (영상 선택 불필요) | ✓ |
| GET / POST / PATCH / DELETE | `/api/library/views` | 내 스마트 조건 조회 / 저장 / ID 기준 이름·전체 조건 수정 / 삭제. 다른 계정의 목록은 수정 불가 | ✓ (본인) |
| PATCH / DELETE | `/api/playlists/[id]` | 이름 변경 / 삭제 (영상은 남음) | ✓ (본인) |
| POST / PUT / DELETE | `/api/playlists/[id]/items` | 영상 추가 / 순서 변경 / 빼기 | ✓ (본인) |
| GET | `/api/playlists/[id]/candidates` | 재생목록 안에서 추가할 보관함 항목 검색·페이지 조회 (숨김 권한 적용) | ✓ (본인) |
| GET | `/api/taxonomy` | 인물·태그 목록과 사용 횟수 | ✗ |
| PATCH / DELETE | `/api/persons/[id]` | 인물 이름 변경(같은 이름이 있으면 합치기) / 삭제(영상의 인물 지정만 해제) | ✓ (ADMIN) |
| GET | `/api/persons/[id]/image` | 프로필 사진 (주소에 경로 해시가 붙어 1주 캐시, `width`를 주면 줄인 WebP) | ✗ |
| POST / DELETE | `/api/persons/[id]/image` | 프로필 사진 올리기(form-data `image`, 파일 앞부분으로 JPG·PNG·WebP 확인, 5MB 이하) / 지우기 | ✓ (ADMIN) |
| POST | `/api/persons/[id]/profile/fetch` | 나무위키 문서(`{wikiUrl}`, `https://namu.wiki/w/…`만)에서 `{summary, facts, imageUrl}` 가져오기. 저장하지 않음 | ✓ (ADMIN) |
| PUT / DELETE | `/api/persons/[id]/profile` | 소개·프로필 표 저장 `{wikiUrl, summary, facts, fetched, imageUrl?}` (직접 올린 사진이 없을 때만 `i.namu.wiki` 사진을 받아 프로필 사진으로) / 지우기(사진은 유지) | ✓ (ADMIN) |
| PATCH / DELETE | `/api/tags/[id]` | 태그 이름 변경(같은 이름이 있으면 합치기) / 삭제 | ✓ (ADMIN) |
| GET | `/api/library/storage` | 라이브러리 용량, 파일 없는 영상 수, 저장 폴더(NAS)에 닿지 않아 확인 못 한 영상 수(`offlineFiles`), 디스크 남은 공간 | ✓ |
| POST | `/api/library/relocate` | `{from, to, apply}` 옛 저장 경로 안의 영상·썸네일 경로를 새 경로로 바꿈. `apply:false`면 개수와 새 경로에서 확인한 파일 수 `{count, sampled, found}`(설정 화면은 found=0이면 "그대로 두기"를 권함), `true`면 DB 백업 후 한 트랜잭션으로 바꿈 `{count, backup}` | ✓ (ADMIN) |
| POST | `/api/library/refresh-info` | 길이·해상도·용량이 빈 영상을 파일에서 읽어 채움 | ✓ |
| GET / POST | `/api/library/fetch-chapters` | 기존 영상 챕터 가져오기 진행 상황 `{running, total, checked, found, failed}` / 시작 (영상은 다시 받지 않음) | ✓ |
| GET | `/api/library/shared-storage` | `{shared}` 다른 PC의 서버와 저장 폴더를 같이 쓰는지 (영구 삭제·링크로 바꾸기 확인 창이 "파일은 남깁니다"로 안내, `lib/use-shared-storage.ts`). 설정을 저장하면 열린 화면에 바로 반영 | ✓ |
| GET | `/api/library/export` | 라이브러리 JSON 내보내기 (계정 정보 제외) | ✓ |
| GET | `/api/library/backup` | DB 파일 내려받기 | ✓ (ADMIN) |
| GET | `/api/stream?id=&type=` | 영상/썸네일/자막(`type=sub&lang=`)/탐색 미리보기(`type=preview`) 스트리밍. `type=video&q=720`·`q=480`·`q=audio`이면 그 사본(소리 파일은 audio/mp4, `download=1`과 함께면 "제목 (720p).mp4"·"제목 (480p).mp4"·"제목 (소리).m4a"로 내려받기, 없으면 404 — 원본으로 바꿔 주지 않음, 이어 받던 Range가 어긋나므로). 내려받기(`download=1`)는 늘 원본. NAS 공유 폴더에 닿지 않으면 503과 안내 문구(플레이어가 읽어 720p 전환 대신 표시) | ✗ |
| GET | `/api/comments/[mediaId]` | 댓글 목록 (페이지네이션) | ✗ |
| POST | `/api/comments/[mediaId]` | 댓글 작성 | ✓ |
| DELETE | `/api/comments/[mediaId]/[commentId]` | 댓글 삭제 | ✓ (본인/ADMIN) |
| GET | `/api/settings` | 앱 설정 조회 | ✓ (ADMIN) |
| POST | `/api/settings` | 앱 설정 저장 (`DOWNLOAD_PATH`·`REGISTRATION_OPEN`·`SHARED_STORAGE`만. `SHARED_STORAGE`="true"는 설정 화면 "다른 PC의 서버와 이 폴더를 같이 씀": 영구 삭제·링크로 바꾸기·다시 받기가 NAS 파일을 지우지 않고 이 서버 목록에서만 뺌, 영상마다 NAS에 정보 파일을 남김(켜져 있으면 저장 경로 카드에 "NAS에 정보 파일 남기기" 버튼, `POST /api/library/import action:"write-info-files"`), `media-storage.ts` `sharesStorage()`). 저장 경로가 바뀌면 폴더에 검사 파일을 실제로 쓰고 지워 본 뒤 저장. 설정 화면은 저장 뒤 옛 경로를 가리키는 영상이 있으면 `/api/library/relocate`로 바꿀지 물음 | ✓ (ADMIN) |
| GET | `/api/fs?path=` | 서버 폴더 목록 탐색 | ✗ |

---

## 6. 주요 기능별 흐름도

### 영상 추가 흐름

```
사용자
  │
  │ 1. URL 입력 후 "미리보기" 클릭
  ▼
/api/media/metadata  ──► yt-dlp --dump-json --no-playlist --flat-playlist -I 1:2 URL
  │                           │   (항목이 2개 이상이면 재생목록 링크 → 거절)
  │◄──────────────────── 제목, 썸네일 URL, 길이, 이미 저장된 영상(duplicate)
  │
  │ 2. "다운로드 & 저장" 클릭
  ▼
/api/media (POST) ── 중복 링크면 409 (YouTube는 영상 ID로 비교)
  │
  ├─► DownloadJob(QUEUED) 저장 → 202 {job} 즉시 응답
  │     (화면은 입력칸을 비워 다음 링크를 바로 넣을 수 있음)
  └─► kickQueue()

lib/download-queue.ts (서버 프로세스 안, 한 번에 1개, 추가 시각이 이른 것부터)
  │
  ├─► 일시정지면 다음 작업을 꺼내지 않음 (맨 앞으로 = 가장 이른 대기 작업보다 앞선 시각으로 바꿈)
  ├─► 저장 폴더(NAS)에 닿지 않으면 작업은 QUEUED로 두고 멈춤 → 60초 뒤(또는 화면 조회 때) 다시 확인
  │     (받기 시작 직후 끊겨도 실패 대신 QUEUED, 다운로드 화면에 안내 띠)
  ├─► 상태 RUNNING, 진행률은 1초에 한 번 DB에 기록
  ├─► yt-dlp 실행 → 영상 다운로드 (자막 선택 시 ko/en .vtt 함께)
  ├─► ffmpeg → 영상+음성 병합 → .mp4 (호환 안 되면 .mkv)
  ├─► 썸네일 → public/media/ 저장
  ├─► 파일에서 길이·해상도·용량 읽기
  ├─► 한 트랜잭션으로 Media + Person + Tag/MediaTag 저장
  │     (options.replaceMediaId = 다시 받기면 새 영상 대신 replaceMediaFile로 그 영상의 파일·길이·해상도·용량을 바꾸고 옛 파일 삭제)
  └─► 상태 DONE(mediaId) / 실패 시 FAILED / 취소 시 CANCELED(부분 파일 삭제)

화면(useDownloads): 진행 중이면 1.5초, 아니면 15초마다 /api/downloads 조회
  → 메뉴 배지에 진행 중 개수, 완료되면 어느 화면에서든 "저장 완료" 알림
서버 재시작 시(instrumentation.ts): RUNNING으로 남은 작업을 QUEUED로 되돌리고 이어서 처리
```

### 영상 재생 흐름

```
사용자 → /play/[id] 접속
  │
  ├─► DB에서 Media, Person, Tag 조회
  ├─► 파일 존재 확인 (fs.existsSync)
  │     파일 없으면 → 원본 URL로 리다이렉트
  │
  └─► <video src="/api/stream?id=&type=video"> 태그 렌더링
        │    (+ 같은 이름의 .vtt 자막이 있으면 <track>)
        │    로그인 사용자: 저장된 위치부터 이어 재생, 10초마다·일시정지·페이지 떠날 때 위치 저장
        │    끝나면 5초 뒤 다음 영상 자동 재생 (보던 목록 또는 ?list= 재생목록 순서)
              │
              ▼
        /api/stream (GET)
              │
              ├─► DB에서 filePath 조회
              ├─► Range 헤더 처리 (HTTP 206 부분 응답)
              └─► 파일 스트리밍 전송
```

### 로그인 흐름

```
사용자 → 아이디/비밀번호 입력
  │
  ▼
/api/auth/login
  │
  ├─► DB에서 username으로 User 조회
  ├─► bcrypt로 비밀번호 검증
  ├─► JWT 생성 (payload: id, username, role)
  └─► 세션 쿠키 설정 (유효기간 7일)
        │
        ▼
  이후 모든 요청에 쿠키 자동 포함
  서버에서 getSession()으로 검증
```

---

## 7. 라이브러리 모듈 설명

### `lib/prisma.ts` — DB 클라이언트

```
앱 전체에서 DB에 접근할 때 사용하는 단 하나의 Prisma 클라이언트.
개발 환경에서 핫리로드 시 중복 생성되지 않도록 싱글톤 패턴 적용.

사용법: import { prisma } from "@/lib/prisma"
```

### `lib/session.ts` — 인증 관리

```
함수 4개:
  encrypt(payload)  → JWT 문자열 생성
  decrypt(token)    → JWT 검증 + payload 반환
  login(user)       → JWT 생성 후 쿠키에 저장
  logout()          → 쿠키 삭제
  getSession()      → 현재 요청의 쿠키에서 세션 읽기

JWT 시크릿: secret.key 파일에서 서버 시작 시 환경변수로 주입
```

### `lib/downloader.ts` — 영상 다운로드

```
함수 2개:
  getMetadata(url)                                   → 제목·썸네일·길이 미리보기용
  downloadMedia(url, quality, {onProgress, signal, subtitles})
                                                     → 실제 다운로드 + 파일 저장
                                                       결과: filePath, thumbnailPath, title, durationSec, width, height

내부 동작:
  1. findYtDlp()  → 번들된 yt-dlp.exe 탐색 (없으면 PATH에서 찾기)
  2. findFfmpeg() → ffmpeg-static 패키지 탐색
  3. yt-dlp 실행 → 영상/음성 분리 파일 다운로드 (-S res,fps,vcodec:h264,acodec:aac 로 mp4 호환 형식 우선)
  4. yt-dlp가 병합 → .mp4 (안 되면 .mkv). 직접 병합(mergeStreams) 경로는 .mkv
  5. 썸네일 저장 → public/media/ 복사
  6. 자막 선택 시 --write-subs --write-auto-subs --sub-langs ko,en → <영상>.<언어>.vtt
  7. signal로 취소하면 프로세스 종료 + 받던 파일 삭제 (DownloadCanceledError)

화질 옵션: best, 1080p, 720p, 480p, audio(MP3)
```

---

## 8. 화면(페이지) 구성

| 경로 | 화면 | 사용 컴포넌트 |
|------|------|---------------|
| `/` | 영상 목록 (메인). 인물 스토리, 오늘의 추천, 가로 줄, 검색(문법 안내)·필터(인물·태그·시청 상태·해상도)·정렬·즐겨찾기는 URL에 남음, 저장한 조건 칩, 보기 방식(격자·목록·표)·격자 크기·한 번에 보일 개수, 이어서 보기, 여러 개 선택(다시 받기 포함), NEW 표시, 카드 "다 봄" 표시 | MediaGrid, MediaTable, PersonStories, HomeHero, MediaRow, MediaCard, WatchedButton, ContinueWatching, BulkActionBar |
| `/shorts` | 쇼츠 (볼 수 있는 영상을 무작위 순서로, 첫 구간 마커 또는 하이라이트 15초씩 자동으로 넘기며 재생, `?person=인물id`면 그 인물만) | ShortsFeed |
| `/stats` | 나의 리포트 (이번 주 시청, 연속 방문, 쇼츠 이번 주, 끝까지 본 영상, 최애 TOP 3 — 모든 기기 합산) | lib/user-activity.ts (로그인 필요) |
| `/add` | 영상 추가 (한 개: 링크 입력·미리보기 / 여러 개: 한 줄에 링크 하나 → 저장 옵션 2단계 → 대기열에 추가, 결과 요약) | DownloadList, TagSuggestions, PersonOptions (로그인 필요) |
| `/play/[id]` | 영상 재생 (인물 이름을 누르면 인물 페이지, 장면 막대(챕터·구간·탐색 미리보기), 챕터 칩, 구간 마커, `?t=초`면 그 시각부터, 극장 모드·화면 속 화면, 재생목록 패널, 긴 메모 접기, 이전/다음 아래 "비슷한 영상") | VideoPlayer, SceneBar, ChapterList, SegmentMarkers, PlaylistPanel, CollapsibleText, FavoriteButton, AddToPlaylist, SaveMediaAs, MediaCard, CommentSection, ViewCounter |
| `/persons/[id]` | 인물 페이지 (프로필 사진, 영상 수·조회 합계·즐겨찾기 수·최근 추가일, 모두 재생·쇼츠로 보기·라이브러리에서 찾기, 소개·프로필 표(나무위키 출처 링크), 영상 전체 최근 추가순) | PersonAvatar, PersonPhotoEditor(관리자), PersonProfile, MediaCard |
| `/edit/[id]` | 영상 정보 수정 | EditMediaForm |
| `/downloads` | 다운로드 대기열 (일시정지·다시 시작, 대기 순서·맨 앞으로) | DownloadList (로그인 필요) |
| `/playlists` | 상단에 이름 입력·재생목록 추가 폼을 항상 표시하여 영상 선택 없이 빈 목록 생성. 생성 실패 시 입력값·오류 표시 유지. 일반·스마트 재생목록을 같은 카드 영역에 표시. 썸네일·실시간 조건 기준 영상 수·종류 배지·조건 요약·바로 재생, 이름 검색과 전체/일반/스마트 필터. 스마트 목록 이름·조건 수정, 생성·수정 후 해당 카드로 초점 이동. 영상이 0개여도 카드 유지, 빈 일반 목록에 보관함 이동 경로 제공 | PlaylistLibrary, SmartPlaylists (로그인 필요) |
| `/playlists/[id]` | 재생목록 상세. 보관함 검색 후 여러 곡·영상을 선택해 목록에 추가하고 기존 항목 표시 | PlaylistEditor, PlaylistAddMedia (본인만) |
| `/manage` | 분류 관리 | TaxonomyManager (관리자 전용) |
| `/login` | 로그인 | - |
| `/register` | 회원가입 | - |
| `/settings` | 서버 설정 (다운로드 경로), 저장 공간, 라이브러리 도구. 항목 바로 가기 | SettingsNav, LibraryTools |
| (없는 주소) | 404 안내 | `not-found.tsx` |

> 재생·수정 화면은 `loading.tsx`로 스트리밍되므로, 없는 영상 ID는 404 화면을 보여주되 HTTP 상태는 200 + `noindex`입니다 (Next.js 스트리밍 규칙).

### 컴포넌트 관계

```
layout.tsx
  └── Nav.tsx              ← 모든 페이지 상단 공통 네비게이션 (모바일: 하단 탭 바 홈·쇼츠·추가·재생목록·메뉴, "메뉴"가 드로어를 엶)
  └── Providers
        ├── SessionContext  ← 로그인 상태 전역 공유 (로딩 중 undefined / 비로그인 null)
        └── ToastProvider   ← 알림 팝업 전역 공유 (alert·confirm 대신 사용)

page.tsx (메인)
  └── MediaGrid.tsx        ← 검색·필터 + 카드 그리드(격자·목록) 또는 MediaTable(표) + 페이지네이션
        ├── PersonStories.tsx    ← 인물 스토리 줄 (선택 모드가 아닐 때)
        ├── HomeHero.tsx         ← 오늘의 추천 (아래 세 개와 함께 검색·필터 없이, 기본 정렬(최근 추가순) 첫 페이지일 때만. 검색창은 홈 맨 위)
        ├── ContinueWatching.tsx ← 이어서 보기
        ├── MediaRow.tsx         ← 가로 줄들 (lib/home-feed.ts가 서버에서 고른 id)
        ├── MediaCard.tsx  ← 카드 1개 (썸네일, 인물, 짧은 제목, 검색에 맞은 장면 링크, 날짜·태그 3개 + N 한 줄, 길이, 진행률, NEW)
        │     ├── FavoriteButton.tsx
        │     └── WatchedButton.tsx  ← "다 봄" 켜기/끄기 (로그인 사용자)
        └── BulkActionBar.tsx    ← "여러 개 선택" 모드일 때

play/[id]/page.tsx
  ├── VideoPlayer.tsx      ← 영상 재생 (이어보기, 자막, 단축키, 재생 순서: 멈춤·순차·반복·랜덤, 극장 모드·화면 속 화면) — 재생 순서는 lib/play-order.ts(player-prefs의 playMode, 랜덤 재생 기록. 음성만 듣기는 다음 3곡을 미리 골라 두므로, 기록은 고를 때가 아니라 이미 들은 곡으로 실제 넘어갈 때 startShuffleRound로 새로 시작)에 두고 유튜브 플레이어(ExternalMediaPlayer)와 같이 씀
  │     ├── SceneBar.tsx / ChapterList.tsx / SegmentMarkers.tsx  ← 구간·챕터 목록은 VideoPlayer가 들고 셋이 함께 씀
  ├── ExternalMediaPlayer.tsx ← 유튜브 링크 영상 재생 (lib/youtube-iframe-api.ts). PC 크롬·엣지에선 화면 속 화면 버튼(I): lib/doc-pip.ts 창 안 public/yt-pip.html 틀(창 주소가 about:blank라 바로 띄우면 유튜브 오류 153)에 유튜브 플레이어를 새로 띄워 보던 시간부터 잇고 가사 줄도 띄움, 본 화면은 멈춤·닫으면 그 시간부터 이어 재생, 다른 영상으로 바뀌면 창을 4초 맡겨(lib/doc-pip.ts parkPipWindow) 다음 플레이어가 이어 받음(유튜브·내 파일 영상 모두). 창 안 가운데 양옆 이전·다음 버튼(.pip-nav, 재생 화면이면 버튼 줄과, 작은 창이면 작은 창 버튼과 같게 넘김)
  ├── PlaylistPanel.tsx    ← 재생목록으로 재생 중일 때 목록
  ├── CollapsibleText.tsx  ← 긴 메모 접기
  ├── FavoriteButton.tsx / AddToPlaylist.tsx
  ├── SaveMediaAs.tsx      ← 기기에 저장 (720p·480p·원본)
  ├── ViewCounter.tsx      ← 조회수 (sessionStorage로 중복 방지)
  └── CommentSection.tsx   ← 댓글 목록 + 작성 (삭제는 화면 내 확인)

edit/[id]/page.tsx
  └── EditMediaForm.tsx    ← 제목·인물·태그·메모 수정 폼 (자동완성, 파일 탐색 모달, 삭제는 화면 내 확인)

add/page.tsx, downloads/page.tsx
  └── DownloadList.tsx     ← 대기열 (lib/use-downloads.ts 공유 폴링)

공통 아이콘: 위 컴포넌트 모두 Icon.tsx 사용
```

### 테마 스타일

- 테마 16개의 이름·기본 강조색·글자 대비 계산은 `lib/ui-theme.ts`에 있다. 어두운 테마에서 밝은 강조색은 색을 그대로 쓰고 버튼 글자(`--primary-ink`)를 어둡게 한다.
- `app/ui-theme.css`는 모든 테마가 같이 쓰는 규칙과 크림 테마, `public/themes/<이름>.css`는 고른 테마만 불러오는 색·무늬 값이다. 새 꾸밈은 공통 규칙에 변수로 두고 테마 파일에는 값만 적는다.
- 주요 변수: `--archive-trim`(띠), `--archive-mark`(대표 그림), `--hero-paper`(인물 카드), `--frame-paper`·`--frame-width`·`--frame-shadow`(영상 틀, 전체 화면·미니 플레이어 제외), `--scene-line`(장면·쇼츠 진행), `--active-paper`·`--active-ink`(고른 항목·재생 중 가사), `--gacha-foil-*`·`--gacha-cta-*`(포카 팩).
- 포켓몬·드래곤볼·치이카와는 새 캐릭터 그림 없이 색과 무늬만 더한다. 드래곤볼·치이카와·용사는 인물 카드와 영상 틀에 전용 규칙을 쓴다.

---

## 9. 파일 저장 구조

영상과 썸네일은 두 가지 경로에 저장될 수 있습니다.

```
기본 경로: public/media/
  → 웹에서 /media/파일명 으로 직접 접근 가능
  → filePath = "/media/파일명.mp4"

커스텀 경로: 설정 페이지에서 지정한 경로
  → 예: D:\Videos\
  → filePath = "D:\Videos\파일명.mp4"
  → 웹에서 직접 접근 불가 → /api/stream 을 통해 서버가 전달

썸네일: 항상 public/media/ 에 복사하여 저장
  → 커스텀 경로 사용 중이어도 썸네일만 public/media/로 이동

자막: 영상과 같은 폴더에 {영상파일명}.{언어}.vtt (예: ….ko.vtt, ….en.vtt)
  → 영상 삭제·다시 받기 시 함께 삭제
```

### 파일명 형식

```
{날짜}_{영상제목}_{화질}_{유튜브ID}.mp4   (병합 형식이 맞지 않으면 .mkv)
예: 2025-07-17_권은비 Hello Stranger_best_CqvYFlVX0fw.mp4

썸네일:
{날짜}_{영상제목}_{화질}_{유튜브ID}.webp
```

---

## 10. 인증·권한 구조

```
권한 2종:
  ADMIN  → 첫 번째 가입 계정. 모든 영상 수정/삭제, 분류 관리, DB 백업 가능
  USER   → 이후 가입 계정. 본인 영상만 수정/삭제 가능
  재생목록·즐겨찾기·재생 위치는 계정별 (관리자도 남의 재생목록은 못 봄)

세션 방식: JWT 쿠키 (유효기간 7일)
  쿠키명: session
  payload: { id, username, role, expires }

보호된 API:
  - 영상 추가 / 수정 / 삭제 / 일괄 작업
  - 다운로드 대기열, 재생 위치, 즐겨찾기, 재생목록
  - 댓글 작성 / 삭제
  - 설정 변경, 저장 공간·내보내기
  - (관리자) 인물·태그 관리, DB 백업
  ※ 재다운로드는 아직 인증 없음 — 보안 작업은 사용자 요청으로 보류 중
```
