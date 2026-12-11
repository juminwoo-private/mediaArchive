# Media Archive A2UI 큐레이션 어시스턴트 설계서

- **작성일**: 2026-12-08
- **대상 브랜치**: `feat/a2ui-curator` (기준 커밋 `1eea7fe`)
- **채택 아키텍처**: 접근 A — 공식 `@a2ui/react` + `@a2ui/web_core` (`v0.9`) + 서버 결정론적 A2UI 조립

---

## 1. 목표 및 범위

### 1.1 핵심 목표
`mediaArchive` 전용 `/assistant` 페이지에서 사용자가 자연어로 영상 보관함을 탐색·큐레이션하면, AI(또는 로컬 규칙 폴백)가 질의 의도를 추출하고 서버가 **표준 A2UI v0.9 JSON 메시지(`createSurface`, `updateComponents`, `updateDataModel`)**를 조립해 공식 `@a2ui/react` 렌더러로 인터랙티브 UI를 렌더링한다.

### 1.2 포함 범위
1. 전용 페이지 `/assistant` 및 내비게이션(`Nav.tsx` `AI 큐레이터` 항목) 추가
2. `POST /api/assistant/a2ui` 엔드포인트(`query` / `action` 분기 처리)
3. 의도 파싱 모듈 `lib/a2ui/intent-parser.ts` (Gemini 우선 + 한국어 규칙 로컬 폴백)
4. A2UI v0.9 메시지 빌더 및 커스텀 카탈로그 (`components/a2ui/catalog.tsx`)
5. 탐색·재필터링·원클릭 재생 + **사용자 확인 클릭 후 플레이리스트 생성** 액션
6. 접이식 **A2UI Protocol Inspector** (수신 메시지·발송 `userAction` JSON 확인)
7. 단위 테스트 (`tests/a2ui-curator.test.cjs`)

### 1.3 제외 범위
- 기존 화면(`/`, `/library`, `/persons/[id]` 등) 전면 교체
- LLM이 임의 HTML/JS 또는 없는 `mediaId`를 생성·실행하는 End-to-End Generative UI
- 확인 단계 없는 자동 DB 쓰기 및 즐겨찾기/태그 일괄 편집 액션

---

## 2. 아키텍처 및 데이터 흐름

### 2.1 의존성
- `@a2ui/react`
- `@a2ui/web_core`
- `zod` (`@a2ui/react` 피어 의존성 범위 `^3.25.76` 준수)

### 2.2 요청-응답 흐름 (`POST /api/assistant/a2ui`)
요청 본문은 두 가지 타입으로 구분된다.

1. **`type: "query"`** — `{ type: "query", prompt: string, surfaceId?: string, overrideFilter?: Partial<LibraryFilter> }`
   - 현재 로그인 세션을 `getSessionUser()`로 조회한다.
   - `parseCurationIntent(prompt, knownPersons, knownTags, overrideFilter)`로 구조화된 `LibraryFilter` + `suggestedPlaylistName` + `wantsPlaylistDraft` + `engine: "gemini" | "local"` + 짧은 해석 요약을 얻는다.
   - 기존 `lib/library-query.ts`의 `queryLibrary(filter, user, 1, 24)`를 호출하고(내부적으로 `visibleMediaWhere(user)` 적용), 로그인 상태라면 `getUserMediaState()`로 즐겨찾기·시청 상태를 결합한다.
   - 서버 빌더가 DB에서 확인된 실제 데이터만을 이용해 **A2UI v0.9 메시지 배열**(`createSurface` 또는 동일 `surfaceId` 갱신용 `updateComponents` + `updateDataModel`)을 결정론적으로 생성해 반환한다.

2. **`type: "action"`** — `{ type: "action", surfaceId: string, action: { name: string; context?: Record<string, unknown> } }`
   - **`refine_filter`**: 사용자가 `FilterChipBar` 칩(예: `안 본 것만`, `인기순`, `4K 이상`, 특정 인물·태그)을 누르면 기존 필터에 델타를 반영해 `queryLibrary`를 재실행하고, 동일 `surfaceId`를 갱신하는 A2UI 메시지를 반환한다.
   - **`create_playlist`**: 사용자가 `PlaylistDraftCard`에서 재생목록 이름을 확인하고 만들기 버튼을 누른 경우 실행한다.
     - `getSessionUser()` 미로그인 시 401 대신 A2UI 안내 상태(로그인 링크 포함)를 반환한다.
     - 전달받은 `playlistName`을 `normalizePlaylistName`으로 정규화한다.
     - 전달받은 `mediaIds`(최대 100건)를 그대로 신뢰하지 않고 `prisma.media.findMany({ where: { id: { in: ids }, AND: visibleMediaWhere(user) } })`로 재검증한 뒤, 본인 재생목록을 생성(`prisma.playlist.create`)하고 `appendToPlaylist`로 항목을 추가한다.
     - 처리 결과(`/playlists/[id]` 바로가기 링크 포함)를 동일 `surfaceId`의 `updateDataModel` / `updateComponents` 메시지로 반환한다.

---

## 3. 의도 파싱 (`lib/a2ui/intent-parser.ts`)

### 3.1 출력 계약 (`ParsedCurationIntent`)
```ts
interface ParsedCurationIntent {
  filter: LibraryFilter;
  summary: string;
  engine: "gemini" | "local";
  wantsPlaylistDraft: boolean;
  suggestedPlaylistName: string;
  limit?: number;
}
```

### 3.2 파싱 전략
- **1차 (Gemini)**: `process.env.GEMINI_API_KEY`가 존재할 때 `GEMINI_SUMMARY_MODEL`(기본 모델 fallback 포함)로 JSON 스키마 프롬프트를 호출한다. DB에 실제 존재하는 인물명/태그명 후보(상위 N개)를 힌트로 제공하여 정확한 철자 매핑을 유도한다.
- **2차 (로컬 한국어 규칙 폴백)**: API 키 미설정·네트워크 오류·응답 파싱 실패 시 즉시 동일한 `ParsedCurationIntent` 계약을 반환한다.
  - 인물·태그 매칭: 등록된 인물명·태그명이 질의에 포함되면 `filter.person` / `filter.tag` 지정
  - 시청 상태: `안 본` / `미시청` → `unwatched`, `보는 중` → `watching`, `다 본` → `watched`
  - 즐겨찾기: `즐겨찾기` / `하트` / `좋아요` → `fav: true`
  - 정렬: `인기` / `조회수` → `viewCount_desc`, `촬영일` / `최근 무대` → `recordedAt_desc`, `최신` / `방금` → `createdAt_desc`, `긴 영상` → `durationSec_desc`, `짧은` → `durationSec_asc`
  - 해상도·저장 방식·기간: `4K`/`UHD` → `uhd`, `1080p`/`FHD` → `fhd`, `링크` → `link`, `소장`/`로컬` → `local`, `최근 N일`/`이번 주`(7일)/`이번 달`(30일) → `days`
  - 플레이리스트 의도: `플레이리스트` / `플리` / `모음집` / `만들어` 포함 시 `wantsPlaylistDraft = true` 및 추천 제목 자동 생성
  - 잔여 키워드는 `filter.q`로 전달해 `parseSearchQuery`와 결합한다.

---

## 4. 커스텀 A2UI v0.9 카탈로그 (`components/a2ui/catalog.tsx`)

공식 `@a2ui/react` / `@a2ui/web_core` v0.9 카탈로그 규격과 `zod` 스키마를 사용해 6종의 도메인 컴포넌트를 등록한다.

1. **`SummaryBanner`**: AI 해석 요약 문장, 파싱 엔진 배지(`Gemini` / `로컬 규칙`), 적용 중인 필터 요약 칩 목록
2. **`KpiStrip`**: 검색 결과 수, 총 재생시간 합계, 대표 인물·상위 태그 요약 수치
3. **`FilterChipBar`**: 현재 조건을 원클릭으로 토글/전환하는 칩 행 (`안 본 것만`, `인기순`, `4K 이상`, 주요 인물/태그, `전체 초기화`) → 클릭 시 A2UI `refine_filter` 액션 발송
4. **`MediaCardGrid`**: 조회된 `mediaIds`에 해당하는 실제 아이템을 `updateDataModel` 경로에서 읽어 기존 `components/MediaCard.tsx`(`borderless`, `cleanTitle`, `listQuery` 전달)로 렌더링
5. **`PlaylistDraftCard`**: 추천 재생목록 이름 입력창, 포함 예정 건수, **확인 후 플레이리스트 만들기** 버튼 → 클릭 시 A2UI `create_playlist` 액션 발송; 완료 후 `/playlists/[id]` 이동 링크 표시, 비로그인 시 `/login?next=/assistant` 안내 표시
6. **`QuickActionRow`**: `보관함에서 보기(/library?...)`, `첫 영상 재생(/play/[firstId]?...)`, `랜덤 1편 바로 재생` 액션 링크·버튼

### 빈 결과(0건) 처리
조건에 맞는 영상이 없으면 오류를 내지 않고 `SummaryBanner` + 조건 완화 제안 `FilterChipBar`(예: 기간/해상도/시청상태 해제)만 포함한 정상 A2UI 서피스를 반환한다.

---

## 5. `/assistant` 페이지 UX & 네비게이션

- **경로**: `app/assistant/page.tsx` (서버에서 DB 상위 인물·태그 기반 예시 프롬프트 4개와 로그인 여부 조회 후 클라이언트 워크스페이스에 전달)
- **네비게이션**: `components/Nav.tsx`의 메뉴 목록에 `AI 큐레이터` (`/assistant`, `sparkles` 아이콘) 추가 (헤더 및 모바일 메뉴/드로어 접근 가능)
- **구성 요소**:
  - 상단 프롬프트 입력 폼 + 빠른 예시 칩 4개
  - 중앙 A2UI 서피스 무대 (`A2uiSurface` 렌더링, 기존 CSS 토큰 `var(--surface-1)`, `var(--primary)` 등 테마 100% 호환)
  - 하단 접이식 **A2UI Protocol Inspector** 토글 (`<details>` 또는 상태 토글): 최근 주고받은 A2UI v0.9 JSON 메시지와 `userAction` 페이로드 확인용

---

## 6. 보안·검증 전략

- **권한 격리**: 모든 검색·재필터·플레이리스트 생성 경로에서 `visibleMediaWhere(user)`를 재적용하여 비공개/삭제 영상이 우회 노출되거나 재생목록에 담기지 않도록 보장한다.
- **쓰기 안전성**: DB 쓰기(`create_playlist`)는 사용자가 UI 버튼을 명시적으로 클릭한 `action` 요청에서만 실행하며, `PLAYLIST_NAME_MAX` 길이 제한 및 최대 100건 상한을 적용한다.
- **검증 계획**:
  - `tests/a2ui-curator.test.cjs`: 로컬 의도 파서 규칙, A2UI v0.9 메시지 구조 및 Zod 스키마 유효성, 0건 완화 서피스 생성, 비권한/최대 개수 제한 검증
  - 기존 회귀 테스트(`library-filter.test.cjs`, `review-fixes.test.cjs`), `npx tsc --noEmit`, `npm run lint`, `npm run build` 전체 통과 확인
