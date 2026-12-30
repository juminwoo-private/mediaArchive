# 인물 페이지 사진 탭(내 사진첩 + 웹 검색·URL 담기) 설계서

- **작성일**: 2026-12-30
- **목표**: 인물 페이지([PersonMediaShowcase.tsx](../../../components/PersonMediaShowcase.tsx))에 **사진** 탭을 추가해, 사용자가 **외부 웹 이미지 검색(네이버 이미지 검색 API)**, **외부 URL(이미지 직링크·X/트위터·웹페이지 추출)**, **직접 파일 업로드**로 고화질 사진을 수집·보관하고 메이슨리 그리드 + 풀스크린 라이트박스로 감상할 수 있게 한다.

---

## 1. 핵심 원칙 및 경계

1. **영상 보관함과 완전 분리 (`PersonPhoto` 전용 테이블)**
   - 사진을 `Media` 테이블에 넣지 않는다. 영상 목록, 랜덤 재생, 쇼츠, 시청 기록, 활동기 캘린더, 영상 KPI 카운트에 사진이 섞이지 않게 하기 위함이다.
   - `PersonProfile`과 동일하게 `ensurePersonPhotoSchema()`로 `CREATE TABLE IF NOT EXISTS "PersonPhoto"`를 자동 보장해 기존 Docker/NAS SQLite DB에서도 별도 마이그레이션 없이 즉시 동작한다.
2. **영구 소장 + 깨짐 방지**
   - 담은 사진은 `<PUBLIC_MEDIA_DIR>/person-photos/<personId>/<photoId>.<ext>`에 원본 저장한다(Docker `/data/media` 볼륨에 영구 보관).
   - 목록 그리드는 기존 `resizeThumbnail()`(WebP)로 가볍게 서빙하고(사진은 `PHOTO_RESIZE_LIMITS`: 15MB·2억 화소까지 줄임. 기본 한도 12MB·4천만 화소를 쓰면 큰 사진이 목록에서도 원본으로 나감), 라이트박스·다운로드에서만 원본을 내려준다.
   - 웹 검색 미리보기·URL 추출은 서버 이미지 프록시를 거쳐 `Referer`/핫링크 차단(`403`)을 우회하되, 사설 IP·DNS SSRF 차단과 크기·타임아웃 제한을 강제한다.
3. **권한 정책**
   - **조회**: 인물 페이지 열람 권한과 동일(비시크릿 숨김 인물 보호 준수). 인물 페이지는 `listVisiblePersonPhotos(user, id)`로 목록을 받아, 볼 수 없으면(`null`) 메모·출처를 화면에 넘기지 않고 사진 탭도 숨긴다. 공개 영상이 있는 인물의 사진은 손님에게도 보인다.
   - **추가**: 로그인 사용자 누구나 가능.
   - **편집·삭제**: 본인이 올린 사진(`userId === user.id`) 또는 관리자(`ADMIN`)만 가능.
   - **인물 대표 프로필 사진으로 지정**: 기존 프로필 정책과 동일하게 관리자(`ADMIN`) 전용.

---

## 2. 데이터 모델 & 파일 저장

### 2.1 SQLite 테이블 (`PersonPhoto`)
```sql
CREATE TABLE IF NOT EXISTS "PersonPhoto" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "personId" TEXT NOT NULL REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "filePath" TEXT NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "fileSize" INTEGER NOT NULL DEFAULT 0,
  "category" TEXT NOT NULL DEFAULT 'other',
  "caption" TEXT NOT NULL DEFAULT '',
  "takenAt" TEXT,
  "sourceUrl" TEXT,
  "sourcePageUrl" TEXT,
  "sha256" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "PersonPhoto_personId_createdAt_idx" ON "PersonPhoto"("personId", "createdAt" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "PersonPhoto_personId_sha256_idx" ON "PersonPhoto"("personId", "sha256");
```

- **카테고리 코드 (`category`)**:
  - `fancam` (`직찍`), `editorial` (`화보`), `airport` (`공항`), `concept` (`컨셉`), `sns` (`SNS`), `other` (`기타`)
- **중복 방지**:
  - 같은 인물(`personId`) 내 `sha256` 유니크 인덱스로 동일 이미지 중복 저장을 차단한다.
  - 웹 검색 결과에는 이미 저장된 `sourceUrl`과 일치하는 항목을 `alreadySaved: true`로 표시한다.
- **인물 병합/삭제 연동 ([app/api/persons/[id]/route.ts](../../../app/api/persons/[id]/route.ts))**:
  - 인물 병합 시 대상 인물에 동일 `sha256`가 없는 `PersonPhoto` 행을 `target.id`로 이관하고(중복 행은 삭제), 물리 파일은 이관된 행의 `filePath`가 그대로 유효하도록 유지한다(중복 삭제된 행의 파일만 정리).
  - 인물 삭제 시 `PersonPhoto` 행 삭제 전 물리 파일들을 함께 삭제한다.

### 2.2 파일 검증 및 저장 (`lib/person-photos.ts`)
- 허용 포맷(매직 넘버 기준): **JPG, PNG, WebP, GIF** (최대 **15MB**).
- 저장 경로: `/media/person-photos/<personId>/<photoId>.<ext>` (`resolveMediaPath`로 실제 경로 해석).
- 저장 시 `sharp(bytes, { limitInputPixels: MAX_PHOTO_PIXELS }).metadata()`(2억 화소까지)로 EXIF 방향을 반영한 `width`·`height`를 계산해 저장(메이슨리 레이아웃 CLS 최소화).

---

## 3. 외부 사진 수집 & 프록시 보안 (`lib/person-photo-sources.ts`)

### 3.1 네이버 이미지 검색 (`GET /api/persons/[id]/photos/search`)
- 환경 변수 `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` 사용(`docker-compose.yml` 주석에도 추가).
- API: NAVER API HUB `https://naverapihub.apigw.ntruss.com/search/v1/image`를 먼저 부르고 401/403이면 `https://openapi.naver.com/v1/search/image` (`display=30`, `start`, `sort=sim|date`, `filter=large|all`). 서버에 15분 캐시(최대 100건), 같은 요청 병합.
- 미설정 시 `{ configured: false, items: [] }`를 반환해 UI가 설정 방법 안내와 함께 URL 가져오기·파일 업로드를 자연스럽게 유도한다.
- 반환 항목: `{ title, imageUrl, thumbnailUrl, width, height, sourcePageUrl, alreadySaved }`.

### 3.2 외부 URL 추출 (`POST /api/persons/[id]/photos/extract`)
- 입력 URL을 `validateExternalMediaUrl()` + DNS 사설 IP 검증(`isPrivateAddress`)으로 검사한다.
- **직접 이미지 URL**:
  - `pbs.twimg.com` 주소는 `name=orig` 파라미터로 자동 승격해 최고화질 원본을 가져온다.
  - 저장할 수 없는 AVIF는 `Accept`에 넣지 않는다(형식을 골라 보내는 사이트가 AVIF를 주면 저장이 실패한다).
  - `Content-Type: image/*` 또는 매직 넘버가 이미지이면 단일 후보로 반환(또는 바로 저장 모드 지원).
- **웹페이지/기사/팬페이지 HTML URL**:
  - HTML을 최대 2MB까지만 읽어 `og:image`, `twitter:image`, `<img src/data-src/srcset>`에서 고화질 후보 URL(최대 24개, 아이콘·로고·트래킹 픽셀 제외)을 추출해 반환한다. 제외는 `icon`·`logo` 등이 파일 이름에서 따로 떨어진 낱말이거나 폴더 이름일 때만 한다.
  - `blog.naver.com`은 본문이 iframe 안에 있어 `m.blog.naver.com`으로 읽고, 본문 사진(`mblogthumb-phinf`)은 `postfiles.pstatic.net/…?type=w3840`으로 바꾼다. EUC-KR 문서는 `decodePage()`로 읽는다.
  - 사용자는 UI에서 원하는 사진만 체크해 한 번에 저장한다.

### 3.3 서버 이미지 프록시 (`GET /api/persons/[id]/photos/proxy?url=...&referer=...`)
- 로그인 사용자 전용.
- `validateExternalMediaUrl()` + DNS 조회 후 모든 IP가 공인 IP인지 검증(리다이렉트 hop마다 재검증, 최대 3회).
- 네이버/위버스(`pstatic.net`)·Bilibili(`hdslb.com`) 등은 도메인에 맞는 `Referer` 헤더를 설정해 403 핫링크 차단을 우회한다.
- 최대 응답 크기 15MB, 타임아웃 10초, 응답 매직 넘버가 이미지가 아니면 415 거부.
- 미리보기 요청(`width=480`) 시 `resizeThumbnail()`로 WebP 축소해 모바일 트래픽 절감.

---

## 4. API 엔드포인트

| Method | 경로 | 기능 | 권한 |
|---|---|---|---|
| `GET` | `/api/persons/[id]/photos` | 저장된 사진 목록 조회 (분류·정렬은 화면에서 함) | 인물 열람 권한 |
| `POST` | `/api/persons/[id]/photos` | 사진 저장 (JSON `{ imageUrl, sourcePageUrl?, category?, caption?, takenAt? }` 또는 `multipart/form-data` 다중 파일 업로드, 한 번에 20장까지). 실패한 것의 순번을 `failedIndexes`로 알린다 | 로그인 사용자 |
| `GET` | `/api/persons/[id]/photos/[photoId]` | 사진 파일 스트리밍 (`?width=480` 리사이즈 WebP, `?download=1` 원본 다운로드, `ETag` 캐시) | 인물 열람 권한 |
| `PATCH` | `/api/persons/[id]/photos/[photoId]` | 카테고리·캡션·촬영일 수정 | 본인 또는 관리자 |
| `DELETE` | `/api/persons/[id]/photos/[photoId]` | 사진 DB 행 및 물리 파일 삭제 | 본인 또는 관리자 |
| `POST` | `/api/persons/[id]/photos/[photoId]/profile` | 해당 사진을 인물 대표 프로필 사진으로 복사 설정 | 관리자 전용 |
| `GET` | `/api/persons/[id]/photos/search` | 네이버 이미지 검색 (`q`, `start`, `sort`, `filter`) | 로그인 사용자 |
| `POST` | `/api/persons/[id]/photos/extract` | 외부 이미지/웹페이지 URL에서 고화질 이미지 후보 추출 | 로그인 사용자 |
| `GET` | `/api/persons/[id]/photos/proxy` | 검색/추출 후보 미리보기용 안전 이미지 프록시 | 로그인 사용자 |

---

## 5. UI / UX 설계

### 5.1 인물 페이지 통합
- [app/persons/[id]/page.tsx](../../../app/persons/[id]/page.tsx):
  - 초기 로드 시 해당 인물의 사진 목록을 전달한다. 목록 상태는 `PersonMediaShowcase`가 들고 있어 탭을 오가도 방금 올린 사진이 남고, 사진을 바꾼 뒤 다른 화면에 갔다가 뒤로 오면(Next가 옛 화면을 되살림) 목록을 다시 받는다.
  - 영상이 0개여도 사진이 있거나 로그인 사용자가 사진 탭으로 진입할 수 있도록 `PersonMediaShowcase`를 표시한다(영상 탭 내부에서 빈 영상 안내 처리).
- [PersonMediaShowcase.tsx](../../../components/PersonMediaShowcase.tsx):
  - `ShowcaseTab`에 `"photos"` 추가: `전체 영상` · `활동기 포토 캘린더` · `3×3 포카 도감` · **`사진 (N)`**.
  - `"photos"` 탭 선택 시 영상 전용 필터 바(곡/직캠/라이브)는 숨기고 전용 `PersonPhotoGallery` 컴포넌트를 렌더링한다.

### 5.2 `PersonPhotoGallery` 컴포넌트 (`components/PersonPhotoGallery.tsx`)
1. **상단 액션 바**:
   - 카테고리 필터 칩(`전체`, `직찍`, `화보`, `공항`, `컨셉`, `SNS`, `기타`) + 정렬(`최신 추가순`, `촬영일순`)
   - 로그인 사용자에게 **`+ 사진 찾기 · 추가`** 토글 버튼 표시(저장된 사진이 0장이면 기본으로 펼쳐진 상태).
2. **수집 패널 (접기/펼치기 서랍 — 3개 서브탭)**:
   - **웹 검색**: 기본 검색어 `{인물명}` + 원클릭 보조 칩(`고화질`, `직찍`, `화보`, `공항`, `컨셉포토`, `인스타`). 결과 카드마다 저장할 카테고리 선택 + **`+ 담기`** 버튼(담는 중 스피너 → `저장됨` 배지, 더 보기는 입력 칸이 아니라 지금 보이는 결과의 검색 조건으로 이어 받음, 결과가 없으면 안내 문구). API 키 미설정 시 발급·설정 안내 표시.
   - **URL로 가져오기**: 이미지 직링크 또는 기사/팬페이지 URL 입력 → **`사진 불러오기`** → 추출된 후보 그리드에서 여러 장 체크 후 **`선택한 N장 저장`**(5장씩 나눠 보내고, 실패한 것은 이유와 함께 알리고 선택된 채로 둠).
   - **파일 올리기**: 다중 파일 선택(JPG/PNG/WebP/GIF) + 카테고리 지정 → 장수 제한 없이 5장씩 나눠 업로드(실패한 장수·이유 안내).
3. **내 사진첩 (메이슨리 그리드)**:
   - CSS Columns 기반 반응형 메이슨리(`모바일 2열 · 태블릿 3열 · 데스크톱 4열`), 각 카드에 `aspectRatio` 지정으로 레이아웃 점프 방지.
   - 카드 호버/하단에 카테고리 배지·촬영일·캡션 표시.
4. **풀스크린 라이트박스 모달**:
   - 어두운 배경, 고화질 원본 이미지, 좌우 버튼·키보드(`←`/`→`/`Esc`, 버튼 툴팁에 키 표시)·모바일 터치 스와이프(두 손가락 확대 중이거나 확대한 채로는 넘기지 않음).
   - `createPortal`로 `body`에 붙인다: 페이지 등장 애니메이션이 `.person-page`에 `transform`을 남겨 그 안의 `position: fixed`는 화면에 맞지 않는다.
   - 뒤로 가기는 페이지를 떠나지 않고 창만 닫고(`history.pushState`), 여는 동안 뒤 화면 스크롤을 잠그고 초점을 창 안에 둔다. 흐림 효과(`backdrop-filter`)는 쓰지 않는다.
   - 하단/측면 정보 바: 카테고리·캡션·촬영일 인라인 수정(본인/관리자), **원본 저장(다운로드)**, **출처 열기**(`sourcePageUrl`/`sourceUrl`), **대표 프로필로 지정**(관리자), **삭제**(본인/관리자).

---

## 6. 검증 계획

1. **단위·통합 테스트 (`tests/person-photos.test.cjs`)**:
   - `PersonPhoto` 스키마 생성, 매직 넘버 검증, `sha256` 중복 차단, 인물 병합/삭제 시 파일·DB 정합성.
   - 권한 검증: 비로그인 쓰기 차단(401), 타인 사진 수정·삭제 차단(403), 본인/관리자 삭제 허용(200), 대표 프로필 지정 비관리자 차단(403).
   - SSRF 방어: 사설 IP/내부망 URL 프록시·추출 차단, X/트위터 `pbs.twimg.com` `name=orig` 변환, HTML 고화질 이미지 후보 추출.
   - 네이버 이미지 검색 응답 파싱 및 미설정 시 graceful fallback.
2. **정적·빌드 검증**:
   - `npx tsc --noEmit --incremental false`
   - `npm run lint`
   - `git diff --check`
   - 관련 테스트 + 전체 테스트 통과 확인
   - `npm run build`
   - [REVISION_HISTORY.MD](../../../REVISION_HISTORY.MD) 최상단 기록
