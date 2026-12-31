# Media Archive 수정 내역 (Revision History)

> 프로젝트 파일 수정 시 최신 항목을 이 문서 최상단에 누적 기록합니다. ([AGENTS.md](AGENTS.md))

---

## [2026-12-31] 휴대폰에서 받은 나무위키 .mht 파일로도 인물 정보 가져오기

### 대상 파일
- `lib/mhtml.ts` (새 파일), `tests/mhtml.test.cjs` (새 파일)
- `components/PersonProfile.tsx`
- `docs/architecture.md`, `docs/plans/task.md`

### 원인 및 수정 내용
- 휴대폰 브라우저의 "페이지 다운로드"는 나무위키 문서를 `.mht`로 저장하는데, 인물 정보의 파일 선택이 `.html`·`.htm`만 받았음.
- MHT는 HTML과 그림을 메일 형식으로 묶은 파일이라 HTML 글자가 `class=3D"..."`처럼 바뀌고 76자마다 줄이 끊겨 있음. 이름만 `.html`로 바꿔 올려도 멤버·프로필 항목을 하나도 읽지 못했음.
- 새 `lib/mhtml.ts`가 MHT 안의 첫 HTML 부분을 꺼내 quoted-printable·base64를 원래 글자로 되돌림. 줄이 이어지는 머리글, 모르는 문자 집합 이름(UTF-8로 읽음)도 처리.
- 파일 선택이 `.mht`·`.mhtml`도 받음. MHT는 그림까지 묶여 커서 파일은 30MB까지 받고, 꺼낸 HTML만 5MB까지 서버로 보냄. 붙여 넣은 글이 MHT여도 같게 처리. 버튼 이름 ".html·.mht 파일 선택", 안내에 휴대폰 저장 방법 추가.

### 검증 결과
- 새 테스트 4개 통과(휴대폰 Chrome 방식 quoted-printable, base64·8bit·한글, MHT가 아닌 파일 구분, 파일 선택 형식).
- Chrome이 직접 만든 MHT로 확인: 시험용 나무위키 HTML을 `https://namu.wiki/w/...` 주소로 연 것처럼 돌려주고 저장(실제 나무위키에는 접속하지 않음). 원본 HTML과 똑같이 소개·항목 1개·멤버 5명·사진 주소·문서 주소를 읽음.
- 분리 폴더 7799에서 PC·390px로 인물 정보에 `.mht`를 올려 "가져온 정보: 항목 1개 · 멤버 5명"이 채워지는 것 확인(저장은 하지 않음).
- 전체 666개 중 664개 통과(portable 1개는 예전부터 실패, `recovery.test.cjs`는 함께 실행할 때만 테스트 실행기 오류, 단독 통과). `tsc`·ESLint 통과(경고 10건은 이번에 손대지 않은 파일).
- 남은 점: Chrome은 저장할 때 `<noscript>`를 빼므로 MHT에서는 표 안 사진 대신 og:image(문서 대표 사진)만 사진 후보가 됨. 실제 휴대폰에서 받은 나무위키 MHT로는 확인하지 않음.

---

## [2026-12-31] 화면 하나를 못 불러오면 새로 고칠 때까지 계속 실패하던 문제 수정

### 대상 파일
- `lib/chunk-reload.ts` (새 파일), `app/global-error.tsx` (새 파일), `tests/chunk-reload.test.cjs` (새 파일)
- `app/error.tsx`, `lib/saved-views.ts`
- `docs/architecture.md`, `docs/plans/task.md`

### 원인 및 수정 내용
- **증상**: 한 번 페이지가 안 열리면 그 뒤로 계속 안 열림.
- **원인**: 화면을 옮길 때 필요한 JS 조각 파일을 하나라도 못 받으면 브라우저 안의 Next 실행기가 그 실패를 기억함. 네트워크가 잠깐 끊긴 경우와, 서버를 새로 빌드해 예전 조각 파일이 사라진 경우에 생김. 그 뒤로는 "다시 시도"를 누르면 링크가 하나도 없는 영어 "This page couldn't load" 화면이 되고, 뒤로·앞으로 가기도 계속 같은 화면이었음. 새로 고쳐야만 풀렸고, 설치한 앱에서는 새로 고침 버튼이 없어 계속 멈춘 것처럼 보임.
- **수정**:
  - `app/error.tsx`: 조각 불러오기 실패면 한 번 자동으로 새로 고치고, "다시 시도"도 새로 고침으로 동작.
  - 자동 새로 고침은 30초에 한 번까지만 해서, 서버가 계속 응답하지 않아도 무한히 반복하지 않음.
  - `app/global-error.tsx`: 레이아웃까지 실패했을 때 나오던 Next 기본 영어 화면 대신 한국어 화면(새로 고침·홈으로). 스타일 파일을 못 받았을 수도 있어 스타일을 화면 안에 바로 적음.
- **함께 고침**: `lib/saved-views.ts`의 표 만들기가 한 번 실패하면(예: DB 잠김) 서버를 다시 켤 때까지 저장 보기·스마트 목록이 계속 실패했음. 다른 표 준비 코드처럼 실패하면 다음 요청에서 다시 시도함.

### 검증 결과
- 고치기 전 7799에서 재현: 조각 하나를 막으면 오류 화면 → 다시 시도 → 영어 화면, 뒤로·앞으로 가기도 실패, 새로 고침해야 풀림. 서버 500과 무응답은 서버가 돌아오면 다음 이동에서 풀려서 이 문제가 아니었음.
- 고친 뒤: 조각을 한 번 못 받으면 자동 새로 고침 1회 뒤 보관함이 정상으로 열림. 조각을 계속 못 받게 해도 새로 고침은 1회뿐이고 반복하지 않음.
- 새 테스트 4개 통과. 전체 661개 중 659개 통과(portable 1개는 예전부터 실패, `recovery.test.cjs`는 함께 실행할 때만 테스트 실행기 오류, 단독 통과). `tsc`·ESLint 통과(경고 10건은 이번에 손대지 않은 파일).
- 사용자가 실제로 겪은 경우가 이 원인인지는 아직 확인하지 않음. 실제 휴대폰·배포판도 확인하지 않음.

---

## [2026-12-30] 키보드로 닿지 않던 팝업과 닫은 뒤 포커스가 사라지던 창 수정

### 대상 파일
- `lib/popup-focus.ts` (새 파일), `tests/popup-focus.test.cjs` (새 파일)
- `components/ThemeQuickSwitchPopover.tsx`, `components/PlayMoreMenu.tsx`, `components/AddToPlaylist.tsx`, `components/ConvertToLinkConfirm.tsx`, `components/EditMediaForm.tsx`
- `docs/architecture.md`, `docs/plans/task.md`

### 원인 및 수정 내용
- 화면 점검: PC 1440px·휴대폰 390px로 24개 화면을 자동 점검하고 펼침·팝업 버튼을 모두 눌러 봄. 가로 넘침·깨진 화면·스크립트 오류는 없었음.
- **테마 빠른 전환·재생 화면 "더보기" 메뉴를 키보드로 쓸 수 없음**: 팝업이 `body` 끝에 붙어 버튼 다음에 Tab을 눌러도 다음 머리글 버튼으로 넘어감 → 열리면 안으로 포커스를 옮김(테마는 지금 고른 테마, 더보기는 첫 항목). 더보기는 ↑/↓/Home/End로 항목 이동. Tab으로 벗어나거나 Esc를 누르면 닫고 연 버튼으로 돌아감. 마우스·손가락으로 열 때는 포커스 테두리가 생기지 않고 스크롤도 움직이지 않음.
- **창을 닫으면 포커스가 화면 처음으로 감**: "재생목록에 저장" 창을 Esc로 닫으면 포커스가 `body`로 빠져 키보드 사용자가 처음부터 다시 찾아가야 했음 → 연 버튼으로 돌려줌. 링크로 전환 확인 창·파일 선택 창도 같게 하고, 링크로 전환 확인 창은 열리면 닫기 버튼에 포커스.
- `useReturnFocus`: 팝업 안 `autoFocus`가 먼저 포커스를 가져가므로 연 버튼은 렌더 중에 기억함. 닫힌 뒤 포커스가 `body`일 때만 돌려줘서, 다른 곳을 눌러 닫았으면 그 포커스를 빼앗지 않음.

### 검증 결과
- 새 테스트 5개 통과. 전체 658개 중 656개 통과: portable 패키지 1개는 예전부터 실패, `recovery.test.cjs`는 함께 실행할 때만 테스트 실행기 메시지 오류(`Unable to deserialize cloned data`)로 실패하고 단독으로는 통과.
- `tsc`·ESLint 통과(경고 10건은 이번에 손대지 않은 파일).
- 분리 폴더 7799 빌드 서버에서 확인: 테마 팝업 Tab 이동·Shift+Tab으로 닫기·Esc 복귀, 더보기 ↑/↓/Home/End·Tab·Esc 복귀, 재생목록 창 Esc 뒤 "재생목록에 저장" 버튼으로 복귀, 390px에서 탭으로 열 때 포커스 테두리·스크롤 변화 없음. 실제 휴대폰과 배포판은 확인하지 않음.

---

## [2026-12-30] NAS 메모리 10GB 증설에 맞춰 컨테이너 설정·안내 문서 변경

### 대상 파일
- `docker-compose.yml`, `docs/synology-ds225-docker.md`

### 원인 및 수정 내용
- NAS 메모리를 2GB에서 10GB로 늘렸는데 설정은 2GB 기준이라 앱이 900MB까지만 쓸 수 있었음 → `mem_limit`·`memswap_limit` 4GB, `NODE_OPTIONS` 2048로 변경. 2GB용 값은 문서와 주석에 남김.
- 키 입력란에 `GEMINI_FREE_DAILY_LIMIT`·`GEMINI_SUMMARY_MODEL` 추가(한도가 없으면 AI 요약이 동작하지 않음), 안내 문서에 키별 용도와 설정 바꾸는 순서 추가.
- 이 파일은 NAS에 자동으로 반영되지 않으므로 NAS의 Container Manager에서 같은 값을 직접 넣어야 함.

### 검증 결과
- YAML 형식과 값 확인. 실제 NAS 컨테이너에서는 확인하지 않음.

---

## [2026-12-30] 인물 사진 기능 10가지 수정 (크게 보기·목록 유지·정보 노출·올리기·검색·URL 가져오기)

### 대상 파일
- `components/PersonPhotoGallery.tsx`, `components/PersonPhotoGallery.module.css`, `components/PersonMediaShowcase.tsx`
- `app/persons/[id]/page.tsx`, `app/api/persons/[id]/photos/` (`route.ts`, `proxy/route.ts`, `[photoId]/route.ts`, `[photoId]/profile/route.ts`)
- `lib/person-photos.ts`, `lib/person-photo-shared.ts`, `lib/person-photo-sources.ts`, `lib/resize-thumbnail.ts`, `lib/outfit-search.ts`
- `tests/person-photos.test.cjs`, `docs/architecture.md`, `docs/plans/task.md`, `docs/superpowers/specs/2026-12-30-person-photos-design.md`

### 원인 및 수정 내용
1. **크게 보기가 화면에 맞지 않음**: 페이지 등장 애니메이션이 남긴 `transform` 안에서 `position: fixed`가 페이지 기준이 됨 → `createPortal`로 `body`에 붙임.
2. **방금 올린 사진이 안 보임**: 목록 상태가 사진 탭 안에 있어 탭을 벗어나면 사라짐 → `PersonMediaShowcase`로 옮김. 사진을 바꾼 뒤 다른 화면에서 뒤로 오면 목록을 다시 받음.
3. **시크릿 인물의 사진 메모 노출**: 페이지가 권한을 보지 않고 목록을 넘김 → `listVisiblePersonPhotos()`로 볼 수 없으면 목록도 탭도 내보내지 않음.
4. **두 손가락 확대가 사진을 넘김**: 한 손가락이고 확대하지 않았을 때, 가로로 민 경우에만 넘김.
5. **저장 실패 미표시**: 서버가 실패한 순번(`failedIndexes`)을 알리고 화면이 장수와 이유를 표시. 5장씩 나눠 보내 20장 넘게도 저장됨.
6. **"더 보기" 검색어 섞임**: 지금 보이는 결과의 검색 조건으로 이어 받고, 늦게 온 이전 검색의 답은 버림.
7. **결과 0건 안내 없음**: 안내 문구 추가.
8. **URL로 가져오기 실패**: 네이버 블로그는 모바일 주소로 읽고 큰 사진 주소로 바꿈, AVIF를 요청하지 않음, EUC-KR 파일 이름·문서 처리, `icon`·`logo`는 따로 떨어진 낱말일 때만 제외, 쉼표가 든 `srcset` 처리.
9. **큰 사진이 목록에서도 원본으로 나감**: 사진은 15MB·2억 화소까지 줄임(영상 썸네일의 한도는 그대로).
10. **크게 보기 마무리**: 버튼 툴팁에 키 표시, 뒤 화면 스크롤 잠금, 초점을 창 안에 유지, 뒤로 가기는 창만 닫음, `backdrop-filter` 제거.

### 검증 결과
- `tests/person-photos.test.cjs`에 7개 추가(고치기 전 실패 확인) → 12개 통과. 전체 652개 중 651개 통과(실패 1개는 사진 기능 이전부터 실패하던 휴대용 패키지 테스트).
- 타입 오류 0, 린트 오류 0, 빌드 통과.
- 별도 시험 서버(7799, 복사한 DB)에서 PC 1440px·휴대폰 390px 화면으로 10가지를 다시 확인. 실제 휴대폰과 운영 서버에서는 확인하지 않음.

---

## [2026-12-30] 인물 사진 웹 검색 NAVER API HUB 전환·API 15분 캐시/수동 검색·메이슨리 오버플로우 수정

- **대상 파일**: `lib/person-photo-sources.ts`, `app/api/persons/[id]/photos/search/route.ts`, `components/PersonPhotoGallery.tsx`, `components/PersonPhotoGallery.module.css`, `tests/person-photos.test.cjs`
- **원인 및 수정 내용**:
  1. **NAVER API HUB 지원**: 네이버 검색 API가 네이버 클라우드 플랫폼 `NAVER API HUB`로 이관됨에 따라 `https://naverapihub.apigw.ntruss.com/search/v1/image`(`X-NCP-APIGW-API-KEY-ID` / `X-NCP-APIGW-API-KEY`)를 우선 호출하고, 구 개발자센터 키로 `401`/`403` 응답 시 `openapi.naver.com`으로 자동 폴백하며 성공 엔드포인트를 메모리에 기억해 불필요한 재요청을 줄였습니다.
  2. **API 할당량 낭비 차단**: 사진 탭/추가 창 열기 시 자동 검색을 제거해 사용자가 `검색` 버튼·빠른 칩을 눌렀을 때만 호출하도록 바꾸고, 서버에 **15분 TTL 캐시(최대 100건)** + **동시 요청 병합(in-flight dedup)** 및 클라이언트 동일 조건 중복 클릭 방지를 추가했습니다.
  3. **검색어·레이아웃 수정**: 기본 검색어에서 불필요한 `고화질` 접미사를 제거해 인물명 그대로 검색하도록 변경했고(`filter=large` 유지), 검색 결과 카드를 원본 비율 유지 4열 메이슨리(`.candidateMasonry`)로 바꾸고 `.collector`에 `grid-template-columns: minmax(0, 1fr)`·`min-width: 0`·`max-width: 100%`·`overflow: hidden`을 지정해 검색창과 사진이 화면 오른쪽으로 벗어나거나 세로로 잘리는 문제를 해결했습니다.
- **검증 결과**:
  - `npx tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - 회귀 테스트 (`tests/person-photos.test.cjs`, NAVER API HUB·폴백·15분 캐시/병합 포함): **5/5 통과 (fail 0)**

---

## [2026-12-30] 인물 페이지 사진 탭(내 사진첩 + 네이버 웹 검색·외부 URL 추출·파일 업로드) 구현

- **대상 파일**:
  - **설계서**: `docs/superpowers/specs/2026-12-30-person-photos-design.md`
  - **공용·백엔드 모듈**: `lib/person-photo-shared.ts`, `lib/person-photos.ts`, `lib/person-photo-sources.ts`, `app/api/persons/[id]/route.ts`, `docker-compose.yml`
  - **API 라우트**: `app/api/persons/[id]/photos/route.ts`, `app/api/persons/[id]/photos/[photoId]/route.ts`, `app/api/persons/[id]/photos/[photoId]/profile/route.ts`, `app/api/persons/[id]/photos/search/route.ts`, `app/api/persons/[id]/photos/extract/route.ts`, `app/api/persons/[id]/photos/proxy/route.ts`
  - **프론트엔드 UI**: `components/PersonPhotoGallery.tsx`, `components/PersonPhotoGallery.module.css`, `components/PersonMediaShowcase.tsx`, `app/persons/[id]/page.tsx`
  - **테스트**: `tests/person-photos.test.cjs`
- **원인 및 수정 내용**:
  1. **전용 저장 구조 (`PersonPhoto`)**: 영상 보관함·재생 대기열과 섞이지 않도록 독립 테이블 `PersonPhoto`(`CREATE TABLE IF NOT EXISTS` 자동 생성)와 `<PUBLIC_MEDIA_DIR>/person-photos/<personId>/` 저장 경로를 분리했습니다. 매직 넘버(JPG·PNG·WebP·GIF, 15MB 이하), `sharp` 해상도 추출, `sha256` 인물별 중복 차단을 적용하고 인물 병합/삭제 시 사진 이관·파일 정리를 연동했습니다.
  2. **외부 사진 수집 & SSRF 방어**:
     - 네이버 이미지 검색 API(`NAVER_CLIENT_ID`/`NAVER_CLIENT_SECRET`, 미설정 시 안내 표시 및 URL/업로드 폴백)와 빠른 키워드 프리셋(`고화질`, `직찍`, `화보`, `공항`, `컨셉포토`, `인스타`)을 구현했습니다.
     - 외부 URL 추출(`extractImagesFromUrl`)에서 X/트위터 `pbs.twimg.com`을 `name=orig` 최고화질로 자동 승격하고, 기사·팬페이지 HTML의 `og:image`/`srcset`/`data-original` 고화질 후보를 추출해 다중 선택 저장할 수 있게 했습니다.
     - 검색·추출 미리보기용 안전 이미지 프록시(`/proxy`)에 `Referer` 우회, 사설 IP·DNS 리바인딩·리다이렉트 hop별 SSRF 차단, 크기 제한, WebP 썸네일 축소를 적용했습니다.
  3. **권한 정책**: 조회는 인물 열람 권한(시크릿 보호)을 따르고, 추가는 로그인 사용자, 수정·삭제는 본인 등록분 또는 관리자, 대표 프로필 사진 지정은 관리자 전용으로 분리했습니다.
  4. **인물 페이지 UI 통합**: `PersonMediaShowcase`에 `사진 (N)` 탭을 추가하고, 저장된 사진이 0장일 때 로그인 사용자에게 수집 패널을 자동으로 열어 주며, 카테고리 필터(`직찍·화보·공항·컨셉·SNS·기타`) + 메이슨리 그리드 + 풀스크린 라이트박스(키보드·스와이프·원본 다운로드·출처 이동·인라인 수정/삭제·대표 프로필 지정)를 구현했습니다.
- **검증 결과**:
  - `npx tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - 신규 회귀 테스트 (`tests/person-photos.test.cjs`): **5/5 통과 (fail 0)**
  - `npm run build` (Next.js 16.2.7 프로덕션 빌드): **성공 (exit 0)**

---

## [2026-12-29] 단축키·툴팁 전체 점검에서 나온 6가지 수정

- **대상 파일**: `lib/shortcut-target.ts`(신규), `components/ShortcutList.tsx`(신규), `components/VideoPlayer.tsx`, `components/ExternalMediaPlayer.tsx`, `components/SceneBar.tsx`, `components/ShortsFeed.tsx`, `components/HomeHero.tsx`, `components/MusicChartTimeline.tsx`, `components/CommandPalette.tsx`, 그림만 있는 버튼이 있는 화면들, `app/globals.css`, `tests/shortcuts-tooltips.test.cjs`(신규), `tests/download-errors.test.cjs`
- **원인 및 수정 내용**:
  1. 재생 속도 등 선택 상자를 고르면 초점이 남아 모든 단축키가 막혔습니다. 마우스로 고른 뒤에는 단축키를 받고, Tab으로 옮겨 온 때만 선택 상자가 키를 쓰게 했습니다. 두 플레이어에 똑같이 있던 판단 코드는 `blocksShortcut` 하나로 합쳤습니다.
  2. 장면 막대를 마우스로 누른 뒤 ↑/↓가 음량이 아니라 5초 이동이었습니다. 목록대로 음량을 조절합니다(Tab으로 옮겨 오면 전처럼 5초 이동).
  3. 쇼츠의 ↑↓·J/K·M 단축키가 어디에도 안내되지 않아 단축키 버튼을 추가했습니다. 올리면 목록이 보이고 누르면 고정됩니다(좁은 화면에서는 숨김).
  4. 이전(Shift+P)·재생(Space / K)·빠른 검색(/) 툴팁, 인기 차트와 홈 미리보기의 ←/→ 안내를 넣었습니다. 차트는 버튼을 누른 뒤에도 ←/→가 듣습니다.
  5. 그림만 있는 버튼에 모두 툴팁을 넣었습니다. 작은 창의 X는 "재생을 끝내고 닫기"입니다.
  6. 쇼츠 문구: "전체 보기" → "재생 화면으로 이동", "소리 (M)" → "소리 켜기/끄기 (M)", "디지캠 REC 오버레이" → "캠코더로 찍은 것처럼 보기".
- **검증 결과**: `tsc`·eslint 통과, 프로덕션 빌드 성공. 전체 테스트 640개 중 637개 통과. `53b94d9`에서 안내 문구만 바뀌고 그대로 남아 실패하던 오류 문구 테스트는 새 문구에 맞춰 통과를 확인했습니다. 나머지 실패 2개는 이번 수정과 무관합니다: 휴대용 패키지 테스트(기존, libvips DLL 없음), ffmpeg 변환 테스트(동시에 돌릴 때만 시간 초과, 따로 돌리면 통과). 시험 서버(7799)와 Chrome에서 1~4·6번 동작과 24개 화면의 툴팁을 확인했습니다. 유튜브 링크 영상과 실제 휴대폰은 확인하지 않았습니다.

---

## [2026-12-29] 재생 화면 단축키 버튼 툴팁에 단축키 목록 표시

- **대상 파일**: `components/VideoPlayer.tsx`, `app/globals.css`
- **원인**: 툴팁이 "단축키 (?)"뿐이라 어떤 키가 설정돼 있는지 알 수 없었고, 물음표(목록을 여는 키)는 설명이 빠진 것처럼 보였습니다.
- **수정 내용**:
  1. 버튼에 마우스를 올리면 키와 기능을 두 열로 보여 주는 툴팁을 띄웁니다. 눌러서 펼치는 목록과 같은 자료(`SHORTCUTS`)를 `ShortcutList` 하나로 그리고, 목록을 펼친 동안에는 툴팁을 띄우지 않습니다.
  2. 동작하는데 목록에 없던 이전 영상(Shift + P)과 목록 열기·닫기(?)를 추가했습니다.
- **검증 결과**: `tsc`·eslint·관련 테스트 19개 통과, 프로덕션 빌드 성공. 시험 서버(7799)와 Chrome 창 너비 1440·1024·800에서 툴팁 표시, 눌러서 펼치기, `?` 키로 닫기를 확인했습니다.

---

## [2026-12-28] 세로 직캠·DASH 전용 사이트 화질 선택(`-S res:N`) 개선 및 포맷 미발견 오류 안내 추가

- **대상 파일**: `lib/downloader.ts`, `lib/download-errors.ts`, `tests/url-safety.test.cjs`
- **원인**:
  - `lib/downloader.ts`가 `480p`/`720p`/`1080p` 선택 시 `-f bestvideo[height<=N]+bestaudio/best[height<=N]/best`처럼 세로 픽셀(`height`)만 제한해, 세로 직캠(`360x640`, `480x852`, `720x1280`, `1080x1920`)을 `480p`로 받을 때 일치하는 포맷이 없고 Bilibili 등 DASH 전용 사이트에는 합본 `best`도 없어 `Requested format is not available` 오류가 발생했습니다(`720p`·`1080p`도 의도보다 낮은 해상도로 선택됨).
- **수정 내용**:
  1. `lib/downloader.ts`: `buildYtDlpFormatArgs()`를 분리해 `480p`/`720p`/`1080p` 선택 시 짧은 변 기준 정렬(`-S res:<N>,fps,vcodec:h264,acodec:aac`)과 `-f bestvideo+bestaudio/best`를 사용하도록 변경했습니다(ffmpeg 미사용 경로도 동일하게 `-S res:<N>` 적용).
  2. `lib/download-errors.ts`: `Requested format is not available` 오류에 대해 구체적인 한국어 안내 문구를 추가했습니다.
  3. `tests/url-safety.test.cjs`: `buildYtDlpFormatArgs()` 화질별 인자 검증 및 포맷 미발견 오류 문구 테스트를 추가했습니다.
- **검증 결과**:
  - `npx tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - 관련 테스트 (`tests/url-safety.test.cjs`, `tests/download-queue.test.cjs`, `tests/review-fixes-1223.test.cjs`): **19/19 통과 (fail 0)**
  - 실영상 검증 (`https://b23.tv/C5aXsUM`, `480p`): **`480×852` (319.7초) 정상 다운로드 완료**

---

## [2026-12-28] Bilibili 단축 링크(`b23.tv` / `bili2233.cn`) 자동 해석 및 Bilibili 오류 안내 개선

- **대상 파일**: `lib/url-safety.ts`, `lib/media-url.ts`, `lib/downloader.ts`, `app/api/media/metadata/route.ts`, `app/api/media/route.ts`, `lib/download-errors.ts`, `tests/url-safety.test.cjs`
- **원인**:
  - Bilibili 모바일/공유 단축 링크(`https://b23.tv/...`)가 `/en/video/BV...`·`/zh-Hans/video/BV...`처럼 언어 접두사가 붙은 주소로 302 리다이렉트되는데, 단축 링크를 그대로 `yt-dlp`에 넘기면 `BiliBili` 추출기가 인식하지 못하고 `generic` 추출기로 떨어져 HTML 페이지(`player.html`)만 잡힌 뒤 다운로드가 실패했습니다.
  - 또한 Bilibili의 `HTTP 412` 차단 및 중국어 제한 오류(`大会员`, `所在地区不可观看`, `需要登录`, `视频不见了` 등)가 `lib/download-errors.ts`에서 일괄 "다운로드 엔진 처리 중 오류"로 숨겨졌습니다.
- **수정 내용**:
  1. `lib/url-safety.ts`: `isBilibiliShortUrl()` 및 `resolveExternalMediaUrl()`을 추가해 `b23.tv`·`bili2233.cn` 단축 링크를 허용된 Bilibili 호스트 범위 내에서 최대 3회까지 안전하게 리다이렉트 추적(SSRF·임의 호스트 리다이렉트 차단)하고, 언어 경로(`/en/`, `/zh-Hans/` 등)와 추적 파라미터를 제거한 정규 `bilibili.com` 주소(멀티파트 `p>=2` 유지)로 변환했습니다.
  2. `lib/downloader.ts` · `app/api/media/metadata/route.ts` · `app/api/media/route.ts`: 메타데이터 조회·등록·중복 검사·다운로드·챕터 조회 모두에서 `resolveExternalMediaUrl()`을 거치도록 연결해 기존 대기열의 실패 작업 재시도까지 지원했습니다.
  3. `lib/media-url.ts`: `sameVideoUrl()`이 Bilibili 영상 ID(`BV...`/`av...`/`ep...`/`ss...`)와 파트(`p`) 기준으로 중복을 판별하도록 개선해 추적 파라미터가 다른 동일 영상도 정확히 감지하도록 수정했습니다.
  4. `lib/download-errors.ts`: `HTTP 412`, 로그인/대회원(`需要登录`, `大会员`), 지역 제한(`所在地区不可观看`), 삭제/비공개(`视频不见了`, `稿件不可见`)에 대한 구체적인 한국어 오류 메시지를 추가했습니다.
- **검증 결과**:
  - `npx tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - 단위·회귀 테스트 (`tests/url-safety.test.cjs`, `tests/review-fixes-1223.test.cjs`, `tests/download-queue.test.cjs`, `tests/stage1-bugfixes.test.cjs`): **30/30 통과 (fail 0)**
  - 실주소 검증 (`https://b23.tv/C5aXsUM`): `https://www.bilibili.com/video/BV1c84y1E7ij`로 자동 해석 및 `getMetadata()` 정상 조회(`durationSec: 319.7`, `https://` 썸네일) 확인

---

## [2026-12-26] 전체 버그 수정분 검증 뒤 새로 생긴 문제 6건 수정

- **대상 파일**: `lib/media-info-file.ts`, `lib/media-relocate.ts`, `lib/auto-subtitles.ts`, `lib/play-order.ts`, `components/VideoPlayer.tsx`, `components/PersonMediaShowcase.tsx`, `tests/stage1-bugfixes.test.cjs`, `tests/auto-subtitles.test.cjs`, `tests/play-order.test.cjs`, `docs/architecture.md`, `docs/auto-subtitles.md`, `docs/plans/task.md`
- **원인 및 수정 내용** (아래 두 항목의 수정에서 생긴 문제):
  1. **정보 파일이 NAS에 몰림**: 영상마다 따로 줄을 세워 200개 일괄 작업이 파일 200개를 동시에 썼습니다. 서버 전체에서 한 줄로 하나씩 쓰고, 쓰기 직전에 DB를 다시 읽는 것은 유지했습니다.
  2. **폴더 옮기기 후보가 틀림**: NAS 후보를 파일이 든 폴더로만 바꿔, 하위 폴더째 옮기면 없는 경로가 됐습니다. 공유 폴더도 함께 후보로 줍니다.
  3. **자막 저장 실패가 완료로 보임**: 마지막 저장 오류를 기록만 하고 넘겼습니다. 오류를 그대로 올려 실패와 이유를 보여 줍니다. 임시 폴더 정리는 저장보다 먼저 합니다.
  4. **음성만 듣기 랜덤 재생이 고르지 않음**: 미리 고를 때 기록을 지우지 않게 하면서, 한 바퀴를 다 들어도 기록이 새로 시작되지 않았습니다. 이미 들은 곡으로 실제 넘어갈 때 새로 시작합니다(`startShuffleRound`).
  5. **인물 화면 캘린더·포카 도감에서 영상이 말없이 빠짐**: 유형 필터가 적용되는데 표시와 해제 버튼은 전체 영상 탭에만 있었습니다. 모든 탭에 보이게 했습니다(정렬은 캘린더에서 숨김).
  6. **재생 중인 곡의 화면으로 안 옮겨짐**: 다음 곡으로 넘긴 직후 "영상 보기"를 누르면 이동이 취소되고 다시 시작되지 않았습니다. 같은 영상이면 이어서 옮깁니다.
- **검증 결과**:
  - 1~4번은 고치기 전 코드에서 실패하는 회귀 테스트를 먼저 추가했습니다.
  - 전체 테스트 635개 중 634개 통과. 실패 1개는 전부터 실패하던 `portable.test.cjs`(배포 묶음에 libvips DLL 없음)입니다.
  - `tsc` 통과, 바꾼 파일 eslint 오류 0, `git diff --check` 통과, 프로덕션 빌드 성공.
  - 별도 시험 서버(7799)와 Chrome 휴대폰 크기 화면: 6번을 고치기 전후로 재현해 해결 확인, 5번 표시·초기화, 음성만 듣기 자동 다음·이전·다음, 랜덤 재생 3바퀴 확인.
  - 실제 휴대폰, 실제 NAS, Docker에서는 확인하지 않았습니다.

---

## [2026-12-26] 전체 버그 수정분 코드 리뷰 후속 보완 (High 3 · Medium 3 · Low 2)

- **대상 파일**:
  - `lib/media-relocate.ts`, `app/api/downloads/[id]/route.ts`, `components/VideoPlayer.tsx`, `lib/auto-subtitles.ts`, `app/api/work-center/route.ts`, `components/StageSplitCompare.tsx`, `components/ExternalMediaPlayer.tsx`, `lib/media-files.ts`, `app/api/media/[id]/route.ts`, `tests/stage1-bugfixes.test.cjs`
- **원인 및 수정 내용**:
  1. **High — 회귀 3건 수정**:
     - `lib/media-relocate.ts`: `findRelocatableSources()`에서 UNC 경로의 선행 `\\`가 정규식 치환으로 단일 `\`로 잘리던 문제를 세그먼트 분리 후 `\\\\${segments.slice(0, -1).join("\\")}` 복원으로 수정했습니다.
     - `app/api/downloads/[id]/route.ts`: 휴지통(`deletedAt != null`)에 들어간 영상과 연결된 다운로드 작업을 본인·관리자도 `canViewMedia`의 `!deletedAt` 조건 때문에 404로 삭제·취소·재시도하지 못하던 회귀를 수정했습니다(타인 휴지통 및 비시크릿 숨김 차단은 유지).
     - `components/VideoPlayer.tsx`: `returnToPage` effect cleanup의 무조건적인 `returningRef.current = null` 초기화를 제거해 음성만 듣기 중 이전 곡으로 되돌아올 때의 진행 중 `router.push` 취소 로직과 중복 이동 방지가 정상 동작하도록 복원하고, `await` 중 중단(`stopped`)된 경우에만 잠금을 풀도록 보완했습니다.
  2. **Medium — 엣지 케이스·일관성 3건 수정**:
     - `lib/auto-subtitles.ts`: `invalidateAutoSubtitles()` 호출 시 `job.invalidated = true`를 표시해 이미 실행 중이던 `runJob`의 루프·`finally`가 삭제·교체된 경로에 `.auto-sub.json`/`.vtt`를 다시 덮어쓰지 않도록 막았고, `retryIds` `finally`에도 `try/catch`를 추가했습니다.
     - `app/api/work-center/route.ts` · `components/StageSplitCompare.tsx`: 트랜스코드 대기열 포화(`"busy"`) 시 작업 센터 재시도가 `200 OK` 대신 `429` 안내 응답을 반환하도록 수정하고, 무대 분할 비교도 `temporary: true` 응답 시 즉시 `"unavailable"`로 떨어지지 않고 재폴링하도록 보완했습니다.
     - `components/ExternalMediaPlayer.tsx`: 랜덤 재생(`shuffle`) 시 데스크톱/모바일 다음 버튼과 스와이프 제스처도 `canGoNext`로 활성화되도록 PiP 버튼·`Shift+N`과 동작을 통일했습니다.
  3. **Low — 경미한 엣지 케이스 2건 수정**:
     - `lib/media-files.ts`: `invalidateSubtitleDirCache()`가 점(`.`)이 포함된 폴더 경로(예: `D:\media.archive`)에서도 누락 없이 무효화되도록 `full`과 `path.dirname(full)` 키를 모두 삭제하도록 변경했습니다.
     - `app/api/media/[id]/route.ts`: 단건 삭제 `DELETE`에서도 `TrashError` 발생 시 일반 `500` 대신 원래 상태 코드(`409`/`503`/`403`)와 메시지를 반환하도록 일괄 삭제와 통일했습니다.
  4. **회귀 테스트 추가**: `tests/stage1-bugfixes.test.cjs`에 UNC 하위 폴더 재연결, 휴지통 연결 다운로드 권한, 작업 센터 `busy → 429`, 단건 삭제 `TrashError → 503` 테스트 4건을 추가했습니다.
- **검증 결과**:
  - `npx tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - 전체 테스트 (`tests/*.test.cjs`, `portable.test.cjs` 제외, `--test-concurrency=4`): **630/630 전부 통과 (fail 0)**
  - `npm run build` (Next.js 16.2.7 프로덕션 빌드): **성공 (exit 0)**

---

## [2026-12-25] 전체 코드베이스 정밀 감사 및 3단계 버그 일괄 수정 (실패 테스트 3건 · Critical 2 · High 14 · Medium 18 · Low 6)

- **대상 파일**:
  - **런타임·보안·인증·API**: `lib/server-runtime.ts`, `scripts/lease-process.cjs`, `lib/url-safety.ts`, `lib/outfit-search.ts`, `lib/media-db.ts`, `lib/share-links.ts`, `lib/allowed-paths.ts`, `lib/trash-files.ts`, `lib/playlists.ts`, `app/api/auth/register/route.ts`, `app/api/auth/login/route.ts`, `app/api/auth/session/route.ts`, `app/api/media/route.ts`, `app/api/media/[id]/route.ts`, `app/api/media/bulk/route.ts`, `app/api/downloads/[id]/route.ts`, `app/api/persons/[id]/route.ts`, `app/api/persons/[id]/image/route.ts`, `app/api/tags/[id]/route.ts`, `app/api/comments/[mediaId]/route.ts`, `app/api/comments/[mediaId]/[commentId]/route.ts`, `app/api/playlists/route.ts`, `app/api/playlists/[id]/route.ts`, `app/api/playlists/[id]/items/route.ts`, `app/api/shorts-watch/[mediaId]/route.ts`, `app/api/work-center/route.ts`, `app/api/push/route.ts`
  - **다운로더·변환·자막·스트리밍·NAS**: `lib/media-transcode.ts`, `lib/media-preview.ts`, `lib/downloader.ts`, `lib/download-queue.ts`, `lib/auto-subtitles.ts`, `lib/media-info-file.ts`, `lib/media-storage.ts`, `lib/media-files.ts`, `lib/media-probe.ts`, `lib/media-relocate.ts`, `lib/convert-to-link.ts`, `app/api/stream/route.ts`, `app/api/media/[id]/low-quality/route.ts`
  - **플레이어·프론트엔드·설정**: `components/VideoPlayer.tsx`, `components/ExternalMediaPlayer.tsx`, `components/SaveMediaAs.tsx`, `components/usePlayerGestures.ts`, `components/LibraryPage.tsx`, `components/MediaGrid.tsx`, `components/PersonMediaShowcase.tsx`, `components/LibraryTools.tsx`, `components/VideoDiscovery.tsx`, `components/PlaylistEditor.tsx`, `app/play/[id]/page.tsx`, `app/persons/[id]/page.tsx`, `app/discover/stages/StageGuideControls.tsx`, `app/settings/page.tsx`, `app/add/page.tsx`, `lib/play-order.ts`, `lib/use-shared-storage.ts`, `lib/saved-filters.ts`
  - **테스트**: `tests/stage1-bugfixes.test.cjs` (신규), `tests/responsive-thumbnail.test.cjs`, `tests/playback-regressions.test.cjs`
- **원인 및 수정 내용**:
  1. **1단계 (테스트 실패 3건 + Critical 2건 + High 14건)**:
     - **서버 잠금·테스트 회귀**: `lib/server-runtime.ts`의 `previous.pid === identity.pid` 우회를 제거하고 `scripts/lease-process.cjs`에서 `pid === process.pid`를 판정하도록 옮겨 Docker PID 1 재시작과 동시 잠금 테스트(`tests/runtime.test.cjs`)를 모두 만족시켰습니다. `tests/responsive-thumbnail.test.cjs` 스텁에 `isNetworkPath`를 보완하고, `VideoPlayer` `playInPlace`의 불필요한 비경계 `await`와 조기 반환 시 `stopSilence()` 누락을 수정했습니다.
     - **Critical**: `runFfmpeg`·`buildPreview`·MissAV `ffmpeg` `close` 콜백의 동기 파일 작업을 `try/catch`로 감싸 미포착 크래시·대기열 데드락을 차단했고, `VideoPlayer`의 `parsedLyrics` 폴백을 `lyrics` prop 대신 `savedLyrics`로 고쳐 시간 가사 저장 직후 되돌림·덮어쓰기 데이터 손실을 수정했습니다.
     - **보안·API 무결성**: IPv4-mapped IPv6(`::ffff:7f00:1`) 16진수 정규화 및 `fe80::/10` SSRF 우회를 차단하고, `findDuplicateMedia`에 `deletedAt: null`을 적용해 휴지통 영상 노출·재등록 차단을 해소했습니다(정책 A). 최초 회원가입을 `bcrypt.hash` 선계산 + 트랜잭션으로 원자화했고, 관리형 공유 링크 30개 상한 초과 시 탈락 활성 링크를 명시 해제했으며, `PATCH /api/media/[id]` 및 `validateMediaFilePath`의 비문자열·내부망 썸네일 URL 검증을 보강했습니다.
     - **다운로더·자막·변환·스트리밍·설정·재생**: `auto-subtitles`의 `filePath` 일치 검사·완료 작업 정리·빈 `filePath` 편집 차단을 적용했고, `copyFileWithProgress`의 스트림 `close` 대기·`rm` 재시도, `media-transcode`의 `globalThis` 캐시 통합·경로별 `skipped` 무효화, `media-info-file`의 고유 임시 파일·`mediaId` 직렬화, 비-UNC 저장소 오프라인 판정, `/api/stream` 누락 MIME 7종(`.mov`, `.m4v`, `.avi`, `.wav`, `.flac`, `.aac`, `.gif`) 추가, `/settings` 조회 실패 시 폼 잠금 유지, `SHARED_STORAGE` 저장 즉시 이벤트 동기화, `SaveMediaAs` `key={media.id}`·`effectiveQuality` 보정, `VideoPlayer` `goPrevious`·경계/1곡 폴백·`goQueuedNext`의 `stepsInPlace`/`skipLinks` 준수를 반영했습니다.
  2. **2단계 (Medium 18건)**:
     - 휴지통/시크릿 경계 누수(`downloads/[id]`, `persons/[id]/image`, `work-center`), `TRASH_PENDING` `P2002` → `409`, 인물 병합 시 `ArtistFollow`·`PersonCollectionRule` 이관, `GET /api/auth/session`의 DB 검증(`getSessionUser`), 비정상 JSON/타입·`TrashError`·플레이리스트 중복 추가 트랜잭션 처리를 수정했습니다.
     - 다운로드 재시도 원자화·중복 검사 및 `cancelJob`/`moveJobToFront` 시 저장소 대기 즉시 재확인, 자막 폴더 캐시 무효화 및 `type=sub` `no-cache`, `auto-subtitles` `finally` 분리·재시도 원복·취소 철회, `probeMediaInfo`/`probeMedia` `-nostdin`+25초 타임아웃, 트랜스코딩 대기열 포화 시 `temporary: true` 반환, `findRelocatableSources`의 UNC 하위 폴더 보존을 반영했습니다.
     - `VideoPlayer` 1곡 목록 미니플레이어 버튼·`findPrevious` 자기 자신 제외·`returningRef` 초기화·문서 PiP `/shorts` 정지·랜덤 미리받기 이력 보존·`audioOnlyRef` 최신 참조·초기 `startAt`/`resumeFrom` 보존·720p/480p 일시 오류 재시도, `ExternalMediaPlayer` 소수점 시작 시각 PiP 복귀 되감김 방지, `/library` `explicitSize` 복원, 링크 전용 가수 무대 도감 링크, 웹 푸시 언팔로우 가수 정리, 인물 페이지 캘린더·3×3 필터 연동, 무대 도감 `refreshDownloads()`, 챕터 폴링 일시 실패 내성, 경로 변경 성공 배너 보존, 비-JSON 에러 파싱 가드를 수정했습니다.
  3. **3단계 (Low 6건 — `media-file-backup`의 `pending`은 미백업 잔여 수 의도 스펙으로 유지)**:
     - `/api/stream` 일반 `If-None-Match` `!disableCache` 통일, `downloader` 폴백 썸네일 `targetUrl` 전달, `writableFolderProblem`의 `statusCache` 무효화, `POST /api/media` URL별 동시 등록 락, `usePlayerGestures` `Text` 노드/Node 테스트 안전 처리, `ExternalMediaPlayer` `goNext` 랜덤 재생 지원, `useSavedFilters` `importLocal` 성공 기준 정리, `PlaylistEditor` `router.refresh()` props 동기화를 반영했습니다.
- **검증 결과**:
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - 전체 테스트 (`tests/*.test.cjs`, `portable.test.cjs` 제외, `--test-concurrency=4`): **626/626 전부 통과 (fail 0)**
  - `npm run build` (Next.js 16.2.7 프로덕션 빌드): **성공 (exit 0)**

---

## [2026-12-25] 저사양 리눅스 NAS(DS225+) CPU 화질 변환 시 스레드 제한(`FFMPEG_THREADS`) 추가

- **대상 파일**: `lib/media-transcode.ts`, `Dockerfile`, `docker-compose.yml`, `tests/media-transcode.test.cjs`
- **원인**: GPU가 없는 2GB RAM DS225+에서 480p/720p 변환 시 `libx264`가 스레드 제한 없이 모든 CPU 코어와 메모리를 점유해 웹 페이지 응답이 일시적으로 멈추는 현상이 발생했습니다.
- **수정 내용**: `FFMPEG_THREADS` 환경 변수(1~16)를 지원하고, 3GB 이하 리눅스 환경 및 Docker 기본값으로 `-threads 2`를 적용해 변환 중에도 웹 서버용 CPU·메모리 여유를 확보하도록 수정했습니다.
- **검증 결과**: `npx tsc --noEmit`, `npx eslint lib/media-transcode.ts`, `node --test tests/media-transcode.test.cjs` 통과.

---

## [2026-12-25] Watchtower 컨테이너 자동 업데이트 추가

- **대상 파일**: `docker-compose.yml`, `docs/synology-ds225-docker.md`
- **배경**: 코드 수정 후 GitHub Actions로 새 이미지가 올라올 때마다 DSM에서 수동으로 컨테이너·이미지를 삭제하고 다시 빌드하는 번거로움을 없애기 위해 자동 업데이트를 구성했습니다.
- **수정 내용**: `docker-compose.yml`에 `containrrr/watchtower` 서비스를 추가하고 `WATCHTOWER_LABEL_ENABLE=true`, `WATCHTOWER_CLEANUP=true`, `WATCHTOWER_POLL_INTERVAL=300`(5분), `mem_limit: 64m`으로 설정해 `media-archive` 컨테이너만 안전하게 자동 업데이트하고 구 이미지를 정리하도록 했습니다.

---

## [2026-12-25] Docker 컨테이너 재시작 시 PID 1 재사용으로 서버 잠금이 영구 차단되던 문제 수정

- **대상 파일**: `lib/server-runtime.ts`
- **원인**: Docker 컨테이너 안에서는 `node server.js`가 항상 `PID 1`로 실행됩니다. 컨테이너를 재시작하면 같은 호스트명과 같은 `PID 1`을 다시 받는데, `claimServerLease`가 `isAlive(previous.pid)`로 자기 자신(`PID 1`)을 살아 있는 이전 서버로 오인해 영구적으로 500 오류(`같은 라이브러리 서버가 이미 실행 중입니다`)가 발생했습니다.
- **수정 내용**: `previous.host === identity.host`일 때 `previous.pid === identity.pid`이면 재시작으로 PID가 재사용된 것이므로 잠금을 정상 회수하도록 수정했습니다.
- **검증 결과**: `npx tsc --noEmit`, `npx eslint lib/server-runtime.ts`, `node --test tests/instrumentation.test.cjs` 통과.

---

## [2026-12-25] 리눅스 Docker에서 Windows NAS 경로 일괄 이전 지원 및 `/nas` 마운트 경로 분리

- **대상 파일**: `lib/media-relocate.ts`, `app/api/library/relocate/route.ts`, `Dockerfile`, `docker-compose.yml`, `docs/synology-ds225-docker.md`
- **원인**:
  1. 리눅스 컨테이너에서 `path.isAbsolute("\\192.168.133.102\mediaArchive")`가 `false`를 반환해, Windows PC DB를 NAS Docker로 옮긴 뒤 이전 경로를 재연결할 때 `"서로 다른 두 폴더의 절대 경로가 필요합니다"` 오류가 발생하고 이전 경로 자동 탐색도 누락되었습니다.
  2. 컨테이너 NAS 마운트 경로를 `/media`로 두면 `lib/media-files.ts`의 레거시 상대 경로 접두사(`/media/` → `PUBLIC_MEDIA_DIR`)와 충돌할 수 있었습니다.
- **수정 내용**:
  - **`lib/media-relocate.ts`·`app/api/library/relocate/route.ts`**: OS와 무관하게 Windows UNC(`\\host\share`)·드라이브(`D:\...`) 경로를 절대 경로로 인식(`isAnyAbsolutePath`)하고, 리눅스에서도 Windows 경로를 `/nas/...`로 정확히 치환·자동 탐색하도록 수정했습니다.
  - **`Dockerfile`·`docker-compose.yml`·`docs/synology-ds225-docker.md`**: NAS 영상 폴더 마운트 지점을 `/media`에서 `/nas`로 변경해 레거시 `/media/` 접두사와의 충돌을 원천 차단했습니다.
- **검증 결과**: `npx tsc --noEmit`, `npx eslint lib/media-relocate.ts "app/api/library/relocate/route.ts"` 통과.

---

## [2026-12-25] Synology DS225+ (2GB RAM) Docker 배포 구성 및 리눅스 ffmpeg 경로 호환성 수정

- **대상 파일**: `Dockerfile`(새 파일), `.dockerignore`(새 파일), `docker-compose.yml`(새 파일), `scripts/docker-entrypoint.sh`(새 파일), `scripts/build-nas-docker.ps1`(새 파일), `.github/workflows/docker-nas.yml`(새 파일), `docs/synology-ds225-docker.md`(새 파일), `lib/downloader.ts`
- **배경 및 원인**: PC를 켜 두지 않고 기존 Synology DS225+(Intel Celeron J4125, RAM 2GB)에서 24시간 서버를 운영하고 SMB 끊김 없이 NAS 영상 폴더를 직접 마운트하기 위해 Docker 배포 구성이 필요했습니다. 또한 기존 `lib/downloader.ts`의 `findFfmpeg()`가 비-Windows 환경에서도 `/`를 `\`로 치환하고 `ffmpeg.exe`만 찾아 리눅스 컨테이너에서 `ffmpeg`를 인식하지 못하는 문제가 있었습니다.
- **수정 내용**:
  - **`lib/downloader.ts`**: `findFfmpeg()`가 `FFMPEG_PATH` 환경 변수를 우선 확인하고, `process.platform === "win32"`일 때만 `\` 치환·`ffmpeg.exe`를 사용하며, 리눅스에서는 `ffmpeg` 및 `/usr/bin/ffmpeg`·`/usr/local/bin/ffmpeg`까지 탐색하도록 수정했습니다.
  - **`Dockerfile`·`.dockerignore`·`scripts/docker-entrypoint.sh`**: `node:22-bookworm-slim` 멀티스테이지 `standalone` 빌드를 구성하고 `ffmpeg`·`python3`·최신 `yt-dlp`를 포함했습니다(`PUPPETEER_SKIP_DOWNLOAD=true`로 불필요한 Chromium 제외). 컨테이너 기동 시 빈 SQLite 스키마 자동 초기화 및 설정 화면 예약 DB 복원(`applyPendingRestore`)을 처리합니다.
  - **`docker-compose.yml`**: 2GB RAM 보호를 위해 `mem_limit: 900m`, `memswap_limit: 1536m`, `NODE_OPTIONS=--max-old-space-size=512`를 적용하고 `/volume1/docker/media-archive/data:/data`, `/volume1/mediaArchive:/media` 볼륨을 연결했습니다.
  - **`.github/workflows/docker-nas.yml`·`scripts/build-nas-docker.ps1`·`docs/synology-ds225-docker.md`**: 2GB NAS 내부 빌드 부담을 없애기 위해 GitHub Actions 자동 GHCR(`ghcr.io/juminwoo-private/mediaarchive:latest`) 빌드 워크플로우와 PC Docker `.tar` 내보내기 스크립트, DS225+ 단계별 설치 가이드를 추가했습니다.
- **검증 결과**:
  - `npx tsc --noEmit`: 통과 (종료 코드 0)
  - `npx eslint lib/downloader.ts`: 통과 (종료 코드 0)
  - `node --test tests/download-queue.test.cjs tests/recovery.test.cjs`: 22개 테스트 모두 통과
  - `scripts/docker-entrypoint.sh`: 순수 LF 줄바꿈 확인

---

## [2026-12-25] 느린 NAS를 끊긴 것으로 보던 문제와 파일을 닫지 않던 문제 수정

- **대상 파일**: `lib/filesystem-probe.ts`, `lib/file-response-stream.ts`, `app/api/stream/route.ts`, `tests/media-storage.test.cjs`, `tests/stream-cancellation.test.cjs`, `tests/stream-storage-outage.test.cjs`, `docs/architecture.md`, `docs/data-and-runtime.md`
- **원인**: NAS에 파일을 올리는 동안 media 서버의 NAS 확인이 3~6초 걸리는데 3초 안에 답이 없으면 끊긴 것으로 봤습니다. 또 응답하기 전에 끊긴 요청과 HEAD 요청에서 영상 파일을 미리 열고 닫지 않아 Node가 `DEP0137` 경고를 냈습니다.
- **수정 내용**: NAS 확인 한도를 3초에서 10초로 늘렸습니다. NAS가 정말 꺼졌을 때 목록이 막히지 않게 썸네일은 한 번 실패하면 20초 동안 다시 묻지 않습니다. 영상 파일은 실제로 읽어 갈 때만 엽니다.
- **검증 결과**: 경고는 네 가지 요청(끝까지 받기·중간에 끊기·HEAD·답하기 전에 끊기)으로 재현해 모두 사라졌습니다. 전체 테스트와 실제 서버 확인은 아직입니다.

---

## [2026-12-24] 음성을 배경으로 듣다가 곡 사이에서 멈추던 문제 수정

- **대상 파일**: `lib/media-session-hold.ts`, `lib/audio-preload.ts`, `lib/audio-copy-request.ts`, `app/api/media/[id]/low-quality/route.ts`, `components/VideoPlayer.tsx`, `tests/playback-regressions.test.cjs`, `tests/audio-preload.test.cjs`, `tests/audio-copy-request.test.cjs`, `docs/architecture.md`, `docs/plans/task.md`
- **원인**: 화면을 끈 채 듣다가 곡 사이에 소리가 몇 초만 비어도 안드로이드가 크롬을 "안 쓰는 앱"으로 보고 통신을 막고, 약 30초 뒤에는 얼립니다. 그래서 통신이 바로 돌아와도 앱을 다시 열 때까지 멈춰 있었습니다. 소리가 비는 경우는 세 가지였습니다: 통신이 끊겨 다음 곡을 못 받음(미리 받는 곡이 하나뿐), 음악 파일이 나오는 동안은 다음 곡을 미리 받지 않음, 파일이 없는 영상 차례에서 넘어가지 않고 멈춤.
- **수정 내용**:
  - **무음 깔기**: 화면 뒤에서 다음 소리가 바로 나오지 못하면 그 순간부터 무음을 틀어 크롬이 깨어 있게 합니다. 소리가 나오거나 이 앱에서 멈추면 끄고, 통신이 돌아오지 않으면 배터리를 위해 10분 뒤 그만둡니다. 다음 곡을 받아 뒀으면 쓰지 않습니다(켰다 끄면 새 곡 첫머리가 약 1초 버벅임). 비는 동안 잠금 화면에서 일시정지하면 기다리던 넘어가기도 취소합니다.
  - **파일 없는 영상 건너뛰기**: 서버가 소리 파일 요청에 `missing`으로 알리면 화면 밖·음성만 재생 순서에서 뺍니다. 미처 몰랐으면 재생 복구 단계에서 다음으로 넘깁니다. 직접 연 화면에서는 지금처럼 안내를 보여 줍니다.
  - **다음 3곡 미리 받기**: 다음 한 곡에서 3곡으로 늘리고, 음악 파일이 나오는 동안에도 받습니다. 랜덤 재생도 앞으로 틀 3곡을 미리 정합니다.
  - 목록 81개 구간의 경계에서 통신이 끊겨 다음 곡을 못 찾으면, 연결된 뒤 한 번 더 찾습니다.
- **검증 결과**:
  - 안드로이드 17 에뮬레이터의 크롬에서 화면을 끄고, 통신이 오류 없이 조용히 끊기는 상황을 흉내 내 확인했습니다.
    - 고치기 전: 곡이 끝난 직후 통신이 돌아와도 이어지지 않고 크롬이 얼어 멈춤, 파일 없는 영상 차례에서 멈춤.
    - 고친 뒤: 87초 끊김 동안 받아 둔 3곡이 이어지고, 비는 18초 뒤 통신이 돌아온 지 약 4초 만에 다음 곡 재생. 미리 받지 않는 음악 파일 차례에서 39초 비어도 스스로 이어짐.
    - 음악 파일과 파일 없는 영상이 섞인 목록(순차·랜덤), 재생 도중 파일이 사라진 경우, 비는 동안 잠금 화면 일시정지 모두 정상.
  - 전체 테스트 619개: 617개 통과, 실패 2개는 전부터 있던 실패(`음악 파일의 화면 속 화면에서…`, `portable package runs registration…`). 타입 검사·ESLint 통과.
  - **남은 점**: 음악 파일처럼 미리 받지 않는 곡은 화면 뒤에서 시작할 때 첫머리가 약 1초 버벅일 수 있습니다. 실제 휴대폰에서는 확인하지 못했습니다.

---

## [2026-12-24] 네비 안내가 나온 뒤 음악이 이어지지 않던 문제 수정

- **대상 파일**: `lib/media-session-hold.ts`(새 파일), `components/VideoPlayer.tsx`, `tests/playback-regressions.test.cjs`, `docs/architecture.md`, `docs/plans/task.md`
- **원인**: 네비 앱이 안내하는 동안 음악을 잠깐 멈추면, 안드로이드 크롬은 이를 "정지"로 보고 화면 뒤에서 소리 낼 권한(앞쪽 서비스)을 놓습니다. 안내가 끝나 다시 재생돼도 권한을 되찾지 못해 위치만 움직이고 소리는 막히며, 다음 곡에서는 소리 요청이 거절돼 완전히 멈췄습니다.
- **수정 내용**:
  - 재생 중에는 `navigator.mediaSession.playbackState`를 `playing`으로 알리고, 화면 뒤에서 밖의 이유로 멈추면 최대 1분 동안 그대로 두어 권한을 지킵니다.
  - 일시정지 단추·잠금 화면·이어폰·취침 타이머·구간 끝·목록 끝처럼 이 앱에서 멈춘 것은 바로 풉니다. 잠금 화면의 일시정지를 구분하려고 Media Session `pause` 동작을 직접 받습니다.
- **검증 결과**:
  - 안드로이드 17 에뮬레이터의 크롬 158, 네비 앱의 안내 재생 코드를 그대로 쓴 시험용 사본으로 확인했습니다. 같은 시험 페이지에서 번갈아 3번씩: 고치기 전 방식은 3번 모두 소리가 막히고 다음 곡에서 멈춤, `playing` 표시는 3번 모두 정상.
  - 고친 실제 재생 화면(음성만 듣기·순차 재생)에서 안내 1문장·2문장, 안내 도중 화면 끄기, 이어지는 곡 넘김, 잠금 화면 일시정지·재생 모두 정상.
  - 전체 테스트 617개(세 묶음 동시 실행): 614개 통과, 실패 3개. 2개는 전부터 있던 실패(`음악 파일의 화면 속 화면에서…`, `portable package runs registration…`), 1개(`실제 ffmpeg 프로브: 저비트레이트 1080p…`)는 전체 실행에서만 시간 제한을 넘기고 단독 실행에서는 통과. 타입 검사·ESLint 통과.
  - **확인하지 못함**: 실제 휴대폰, 1분 넘는 통화 뒤에 다시 이어지는지(1분이 지나면 전처럼 권한을 놓음).

---

## [2026-12-23] 코드 리뷰 9건 수정 (재생기 끊김 처리·저화질 사본 크기·Bilibili 썸네일과 중복 검사)

- **대상 파일**: `components/VideoPlayer.tsx`, `components/PersistentPlayer.tsx`, `components/DownloadList.tsx`, `lib/media-transcode.ts`, `lib/media-url.ts`, `lib/url-safety.ts`, `lib/media-db.ts`, `lib/download-queue.ts`, `next.config.ts`, `tests/media-transcode.test.cjs`, `tests/review-fixes-1223.test.cjs`(새 파일), `docs/architecture.md`, `docs/plans/task.md`
- **원인 및 수정 내용**:
  - **`components/VideoPlayer.tsx`·`components/PersistentPlayer.tsx`**:
    - 720p 사본이 생략된 영상은 끊겨도 480p로 내려가지 않던 문제: 720p를 실제로 만드는 중일 때만 기다립니다.
    - 확인하는 사이 스스로 되살아난 연결을 다시 불러와 또 끊기던 문제: 다시 재생할 수 있게 되면 확인을 그만두고, 다시 불러오기 직전에 1.5초 더 살핍니다.
    - 첫 조각이 늦게 오는 회선에서 10초마다 다시 불러오기를 되풀이하던 문제: 같은 곳에서 또 멈추면 20·40·80초로 늘립니다.
    - 음성만 듣기를 껐다 켜면 이미 버린 blob 주소로 재생하던 문제: 끌 때 그 주소도 잊습니다.
    - 통신을 기다리다 넘어가기가 취소되면 "바로 다음에 틀기" 영상이 목록에서 사라지던 문제: 실제로 옮기는 순간에 뺍니다.
    - 통신을 기다리는 자동 넘어가기를 취소할 수 없던 문제: 넘어가기 취소·재생 순서 변경 때 함께 버립니다. 직접 누른 이전·다음은 그대로 둡니다.
  - **`lib/media-transcode.ts`**: 새로 만드는 480p가 약 40% 커진 문제. `-cq`를 쓰면 `-b:v` 목표가 무시돼 평균이 상한까지 차오르므로, 상한을 720p 3.5M→3M, 480p 1.5M→1M으로 낮췄습니다. 이미 만들어진 사본은 그대로 둡니다.
  - **`lib/media-url.ts`·`lib/url-safety.ts`·`next.config.ts`·`components/DownloadList.tsx`**: Bilibili 썸네일은 Referer가 붙으면 403이라, `/api/stream?type=thumb`을 거치게 하고 이 주소(휴지통의 `trash-thumb` 포함)에만 `Referrer-Policy: no-referrer`를 붙였습니다.
  - **`lib/media-db.ts`·`lib/download-queue.ts`**: 언어 경로(`/zh-Hans/` 등)가 붙은 채 저장된 Bilibili 주소가 중복 검사에 안 걸리던 문제. 두 곳의 판정을 `sameVideoUrl` 하나로 모았습니다.
- **검증 결과**:
  - 전체 테스트 616개(세 묶음 동시 실행): 613개 통과, 실패 3개. 2개는 이번 수정 전부터 있던 실패(`음악 파일의 화면 속 화면에서…`, `portable package runs registration…`)이고, 나머지 1개(`실제 ffmpeg 프로브: 저비트레이트 1080p…`)는 480p 사본을 기다리는 20초 제한을 넘긴 것으로, `node --test tests/media-transcode.test.cjs` 단독 실행에서는 **통과**했습니다(여러 테스트를 함께 돌린 부하 때문으로 보이나 확정하지는 못함).
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`, 바뀐 파일 `eslint`: **통과**
  - 별도 폴더·DB 사본의 시험 서버(7799)와 휴대폰 크기 크롬에서 확인: 720p가 생략된 영상의 480p 전환, 되살아난 연결을 다시 불러오지 않음, 느린 회선에서 10·20·40초 간격 뒤 재생, 음성만 껐다 켜기, 끊긴 동안 다음 영상 보존·연결 뒤 이동, 기다리던 이동 취소, Bilibili 썸네일(재생 화면 포스터·보관함 카드·휴지통). 받기 목록의 썸네일은 코드로만 확인했습니다.
  - 사본 크기·화질(예전 설정과 비교, 4K 원본 2개의 15초 구간): 480p 0.69→0.66·0.54→0.52Mbps, 720p 1.96→1.87·2.23→2.04Mbps, SSIM 차이 0.003 이내.
  - 실제 휴대폰에서는 확인하지 않았습니다.

---

## [2026-12-23] 720p 변환 보완 (NAS `stat` 타임아웃 보호·비표준 픽셀 포맷 호환성·플레이어 720p 선택 표시)

- **대상 파일**: `lib/media-transcode.ts`, `components/VideoPlayer.tsx`, `tests/media-transcode.test.cjs`
- **원인 및 수정 내용**:
  - **`lib/media-transcode.ts`**:
    - `probeMedia`의 `fs.promises.stat(videoPath)`를 `probeFileSystem(...)`으로 감싸 NAS 일시 지연 시 변환 대기열이 멈추지 않도록 보강했습니다.
    - `probeMedia`에서 `Video:` 스트림의 픽셀 포맷(`pixFmt`)을 추출하고 `isUniversalH264Mp4`에서 표준 8-bit 4:2:0(`yuv420p`, `yuvj420p`)만 호환 원본으로 인정하도록 변경해, 10-bit(`yuv420p10le`)·4:4:4(`yuv444p`) H.264 MP4가 저비트레이트라도 모바일 호환 720p 사본을 생성하도록 했습니다.
    - `TIERS`의 미사용 필드 `bufsizeKbps`를 제거했습니다.
  - **`components/VideoPlayer.tsx`**:
    - 화질 선택을 `720p`로 고정해 둔 상태에서 720p 사본이 생략된 영상을 열었을 때 `<select>`가 빈 칸으로 보이지 않도록 `480p`와 동일하게 비활성 안내 옵션(`720p (원본으로 재생)`)을 유지하도록 수정했습니다.
  - **`tests/media-transcode.test.cjs`**:
    - `yuv420p10le`·`yuv444p`·`yuvj420p` 단위 테스트 및 실제 `ffmpeg` 기반 `yuv444p` 1080p 저비트레이트 영상의 720p 호환 사본 생성 검증을 추가했습니다.
- **검증 결과**:
  - `node --test tests/media-transcode.test.cjs tests/review-fixes.test.cjs tests/performance-optimizations.test.cjs tests/playback-navigation.test.cjs tests/url-safety.test.cjs`: **32개 전부 통과**
  - `npx eslint lib/media-transcode.ts components/VideoPlayer.tsx tests/media-transcode.test.cjs`: **0 errors, 0 warnings**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**

---

## [2026-12-23] 720p 변환 시 원본보다 용량이 커지는 역전 현상 수정 (NVENC 가변 품질·저비트레이트 생략·크기 가드)

- **대상 파일**: `lib/media-transcode.ts`, `tests/media-transcode.test.cjs`
- **원인 및 수정 내용**:
  - Bilibili 1080p(55 MB / 약 2 Mbps)처럼 이미 고압축된 H.264 MP4 원본을 720p로 변환할 때, `h264_nvenc`가 고정 목표 비트레이트(`-b:v 3M`)로 인코딩하고 변환 전·후 용량 비교가 없어 720p 사본이 82 MB로 원본보다 오히려 커지는 문제가 있었습니다.
  - **`lib/media-transcode.ts`**:
    - `probeMedia`에서 전체 평균 비트레이트(`bitrateKbps`)와 원본 파일 크기(`sizeBytes`)를 함께 읽도록 확장했습니다.
    - `isAlreadyLight`를 개선해, 이미 모든 기기에서 호환되는 `H.264 + AAC/MP3 MP4`이면서 `1080p` 이하이고 평균 비트레이트가 `3,000 kbps` 이하인 원본은 불필요한 720p 사본을 만들지 않고 원본을 그대로 사용하도록 했습니다(`4K`, `AV1/VP9/HEVC`, `.mkv`, `Opus` 등 호환성이 필요한 경우 및 `480p` 요청은 기존처럼 생성 유지).
    - `encodeMethods`에서 `h264_nvenc`를 고정 `-b:v 3M` 대신 가변 품질(`-rc vbr -cq <crf> -b:v 0`)로 전환하고, 이미 `H.264`인 원본은 `maxrate` 상한을 원본 비트레이트의 85% 이하(최소 400k, 최대 티어 상한)로 제한했습니다.
    - `shouldDiscardLargerCopy` 안전장치를 추가해, 호환되는 H.264 MP4 원본(512 KB 이상)의 720p 사본이 원본 크기의 95% 이상(480p는 100% 이상)이면 저장하지 않고 폐기한 뒤 `skipped` 처리하도록 했습니다.
  - **`tests/media-transcode.test.cjs`**:
    - `isAlreadyLight`, `encodeMethods`, `shouldDiscardLargerCopy` 단위 테스트와 실제 `ffmpeg`로 생성한 저비트레이트 1080p H.264 MP4의 720p 생략·480p 생성 통합 테스트를 추가했습니다.
- **검증 결과**:
  - `node --test tests/media-transcode.test.cjs tests/review-fixes.test.cjs tests/performance-optimizations.test.cjs tests/url-safety.test.cjs`: **27개 전부 통과**
  - `npx eslint lib/media-transcode.ts tests/media-transcode.test.cjs`: **0 errors, 0 warnings**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**

---

## [2026-12-23] Bilibili `http://` 썸네일 URL의 `https:// 주소만 허용됩니다` 오류 수정

- **대상 파일**: `lib/url-safety.ts`, `lib/downloader.ts`, `app/api/media/route.ts`, `app/add/page.tsx`, `tests/url-safety.test.cjs`
- **원인 및 수정 내용**:
  - Bilibili 영상(`BV1RvyuzLEvh` 등)은 `yt-dlp` 메타데이터에서 썸네일 주소를 `http://i0.hdslb.com/...`로 내려주며, `/add` 화면이 미리보기에서 받은 이 `http://` 썸네일을 `POST /api/media`로 그대로 전달할 때 `validateExternalMediaUrl(thumbnailUrl, { httpsOnly: true })`가 전체 영상 등록을 `400 ("https:// 주소만 허용됩니다.")`로 거절하는 문제가 있었습니다.
  - 또한 `hdslb.com` 썸네일 CDN은 교차 출처 `Referer`가 포함되면 `403`을 반환해 미리보기 이미지가 깨질 수 있었습니다.
  - **`lib/url-safety.ts`**: `normalizeExternalThumbnailUrl`을 추가해 `*.hdslb.com`의 `http://` 썸네일 주소를 `https://`로 승격하도록 했습니다.
  - **`lib/downloader.ts`**: `getMetadata`와 `downloadIntoWorkspace`의 썸네일 폴백 경로에 `normalizeExternalThumbnailUrl`을 적용했습니다.
  - **`app/api/media/route.ts`**: `thumbnailUrl`에 `normalizeExternalThumbnailUrl`을 적용하고, 그 외 공개 `http://` 썸네일은 영상 등록 자체를 실패시키지 않고 미리보기 썸네일만 생략하도록 보완했습니다(내부망·비허용 스킴은 기존처럼 400 차단 유지).
  - **`app/add/page.tsx`**: 미리보기 `<Image>`에 `referrerPolicy="no-referrer"`를 추가해 Bilibili `hdslb.com` 썸네일이 `403` 없이 표시되도록 했습니다.
  - **`tests/url-safety.test.cjs`**: `hdslb.com` HTTPS 승격, `getMetadata` 썸네일 정규화, `POST /api/media`의 Bilibili/공개 HTTP/내부망 썸네일 처리 테스트를 추가했습니다.
- **검증 결과**:
  - `node --test tests/url-safety.test.cjs tests/download-queue.test.cjs tests/download-errors.test.cjs tests/external-media.test.cjs tests/security-hardening.test.cjs tests/security-policy.test.cjs`: **28개 전부 통과**
  - `npx eslint lib/url-safety.ts lib/downloader.ts app/api/media/route.ts app/add/page.tsx tests/url-safety.test.cjs`: **0 errors, 0 warnings**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**
  - 실제 내장 `yt-dlp.exe` 연동 `getMetadata("https://www.bilibili.com/zh-Hans/video/BV1RvyuzLEvh/?share_source=copy_web")` 호출: **성공 (`https://i0.hdslb.com/...` 반환 확인)**

---

## [2026-12-23] Bilibili 다국어 공유 링크(`/zh-Hans/` 등) 자동 정규화 지원

- **대상 파일**: `lib/url-safety.ts`, `lib/downloader.ts`, `tests/url-safety.test.cjs`
- **원인 및 수정 내용**:
  - `https://www.bilibili.com/zh-Hans/video/BV...`처럼 Bilibili 공유 링크에 다국어 경로(`/zh-Hans`, `/zh-Hant`, `/en` 등)가 포함되면 내장 `yt-dlp`가 `BiliBili` 추출기에 매칭하지 못하고 `generic` 추출기로 떨어져 `html` 포맷만 반환하며 다운로드가 실패했습니다.
  - **`lib/url-safety.ts`**:
    - `normalizeExternalMediaUrl` 헬퍼를 추가하고 `validateExternalMediaUrl` 내부에도 적용해, `(www.|m.)?bilibili.com`의 `/video/(BV...|av...)` 및 `/bangumi/play/(ep|ss)...` 경로 앞에 붙은 언어 접두사만 제거하도록 정규화했습니다(쿼리 파라미터 예: `?p=2` 유지, `bilibili.tv` 등 다른 도메인·일반 경로는 미변경).
    - 이에 따라 `POST /api/media`, `POST /api/media/metadata`, 중복 검사, 재다운로드 검증이 모두 정규화된 Bilibili 주소를 일관되게 사용합니다.
  - **`lib/downloader.ts`**:
    - `getMetadata`, `downloadIntoWorkspace`, `fetchChapters`에서도 `yt-dlp` 호출 전 `normalizeExternalMediaUrl`/`validateExternalMediaUrl` 정규화 주소를 사용하도록 보강해, 기존에 실패 상태로 남아 있던 대기열 작업 재시도 시에도 정상 동작하도록 했습니다.
  - **`tests/url-safety.test.cjs`**:
    - Bilibili 다국어 경로 정규화, 비대상 URL·보안 차단 유지, `getMetadata`/`fetchChapters`의 정규화 URL 전달 단위 테스트를 추가했습니다.
- **검증 결과**:
  - `node --test tests/url-safety.test.cjs tests/download-queue.test.cjs tests/download-errors.test.cjs tests/security-hardening.test.cjs tests/security-policy.test.cjs`: **20개 전부 통과**
  - `npx eslint lib/url-safety.ts lib/downloader.ts tests/url-safety.test.cjs`: **0 errors, 0 warnings**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**
  - 실제 내장 `yt-dlp.exe` 연동 `getMetadata("https://www.bilibili.com/zh-Hans/video/BV1isxvzVEmL/?share_source=copy_web")` 호출: **성공 (`【精校】2025偶运 圆滚滚和豆包的射击对决`, 194.235초, 썸네일 포함)**

---

## [2026-12-18] 순차 재생 목록 끝에서 1번째 영상으로 순환 재생 통일 (일반 화면·미니 플레이어 일치)

- **대상 파일**: `lib/play-queue.ts`, `app/play/[id]/page.tsx`, `components/VideoPlayer.tsx`, `components/ExternalMediaPlayer.tsx`, `tests/playback-navigation.test.cjs`, `tests/external-player-compact.test.cjs`
- **원인 및 수정 내용**:
  - 기존에는 `순차 재생` 모드에서 목록의 마지막 영상이 끝났을 때 미니 플레이어(`wrap = true`)는 1번째 영상으로 돌아가 계속 재생했지만, 일반 재생 화면(`VideoPlayer` `sequentialTarget(mini)` 및 `ExternalMediaPlayer` `next` 단일 참조)에서는 멈추는 불일치가 있었습니다.
  - **`lib/play-queue.ts` & `app/play/[id]/page.tsx`**:
    - `loadPlayQueueWindow` 반환 타입에 `firstMedia`를 추가해, 마지막 영상(`!nextId`)이면서 전체 목록이 2개 이상이고 첫 번째 영상이 현재 영상과 다를 때 1번째 영상 정보(`firstMedia`)를 함께 반환하도록 했습니다(`nextMedia === null` 기존 계약과 최대 81개 창 조회 제약은 유지).
    - `app/play/[id]/page.tsx`에서 `loopFirst` prop을 `ExternalMediaPlayer`에 전달했습니다.
  - **`components/VideoPlayer.tsx`**:
    - `sequentialTarget`의 `wrap` 분기에서 `first.id !== currentId` 가드를 추가해 1개뿐인 목록이 자기 자신으로 무한 루프하지 않도록 보호했습니다.
    - `advanceNext`, `hasNextTarget`, `handleEnded`, `playModeOptions`에서 `sequentialTarget(mini)`를 `sequentialTarget(true)`로 통일해 일반 재생 화면에서도 마지막 영상 종료 후 1번째 영상으로 이어지게 했습니다.
  - **`components/ExternalMediaPlayer.tsx`**:
    - `loopFirst` prop과 `sequentialNext = next ?? loopFirst`를 도입해 `nextRef`, `upNext`, `goNext`, 스와이프 제스처, PiP·모바일·데스크톱 `다음` 버튼, `순차 재생` 선택 옵션 활성화 여부가 모두 마지막 영상에서 1번째 영상으로 순환되도록 통일했습니다.
  - `tests/playback-navigation.test.cjs` 및 `tests/external-player-compact.test.cjs`에 순환 대상 반환·UI 활성화·1개 목록 비활성화·`VideoPlayer` 가드 회귀 테스트를 추가했습니다.
- **검증 결과**:
  - `node --test tests/playback-navigation.test.cjs tests/play-order.test.cjs tests/external-player-compact.test.cjs tests/youtube-pip.test.cjs tests/performance-optimizations.test.cjs tests/review-fixes.test.cjs`: **30개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `npm run build`: **성공 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**

---

## [2026-12-18] 감사 Medium·Low(8~17번) 캐시·가시성·공유/리포트 상태·UI 겹침 일괄 수정

- **대상 파일**:
  - `app/api/stream/route.ts`, `app/api/push/route.ts`, `app/api/persons/[id]/follow/route.ts`
  - `components/ShareWatchLaterAction.tsx`, `app/register/page.tsx`, `components/ShareSceneButton.tsx`, `app/s/[token]/page.tsx`
  - `app/settings/page.tsx`, `components/WebPushSettings.tsx`
  - `app/stats/page.tsx`, `components/StageCollectionReportExporter.tsx`, `app/api/discover/stages/report/route.ts`
  - `lib/stage-next.ts`, `components/WorkCenter.module.css`, `components/PwaInstallPrompt.module.css`
  - `app/discover/stages/page.tsx`, `components/ArtistOnboardingCard.tsx`, `components/MediaGrid.tsx`
  - `tests/share-links.test.cjs`, `tests/stage-next.test.cjs`, `tests/artist-onboarding.test.cjs`, `tests/pwa-install.test.cjs`
- **원인 및 수정 내용**:
  1. **공유 스트림 캐시 차단 (#8 — `app/api/stream/route.ts`)**: `?share=` 토큰 요청에서는 공개 영상이라도 모든 응답(리다이렉트·자막·프리뷰·720p·원본/썸네일)에 `Cache-Control: private, no-store`를 적용하고 ETag `304` 단축 응답을 비활성화해 해제·만료 후 캐시 잔존을 방지했습니다.
  2. **인물 팔로우·푸시 목록 가시성 필터 (#9 — `app/api/push/route.ts`, `app/api/persons/[id]/follow/route.ts`)**: `GET /api/push`에 `stagePersonFilter`를 적용해 숨김/삭제 영상만 남은 인물을 제외하고, `PUT /api/persons/[id]/follow`는 현재 사용자에게 보이는 영상이 1건 이상 있는 인물만 팔로우할 수 있도록 검증을 추가했습니다.
  3. **공유 화면 "나중에 보기"·회원가입 복귀·폐기 링크·OG/오프라인 폴백 (#10, #11 — `ShareWatchLaterAction.tsx`, `app/register/page.tsx`, `ShareSceneButton.tsx`, `app/s/[token]/page.tsx`)**:
     - `ShareWatchLaterAction`: `initialSaved` 변경과 상태를 동기화하고, StrictMode 재실행 시 자동 저장 `fetch`가 건너뛰어지지 않도록 요청 직전으로 `autoRanRef`/`saveLater=1` 제거 시점을 조정했습니다. 회원가입 버튼에 `next` 쿼리를 전달하고 `/register` 완료 시 `loginDestination`으로 복귀합니다.
     - `ShareSceneButton`: 발급 링크 `{ id, url }`을 저장해 해당 링크 해제 시 화면에 남은 URL을 즉시 지웁니다.
     - `app/s/[token]/page.tsx`: `publicShareOrigin()`·요청 호스트 기반 `metadataBase`를 지정하고, `playbackFileState(media.filePath)`로 실제 파일 가용성을 검사해 누락/오프라인 시 외부 플레이어로 폴백합니다.
  4. **설정·수집 리포트 카드 상태 동기화 (#12, #13 — `app/settings/page.tsx`, `WebPushSettings.tsx`, `app/stats/page.tsx`, `StageCollectionReportExporter.tsx`, `app/api/discover/stages/report/route.ts`)**:
     - `/settings`에서 관심 가수를 저장하면 `refreshKey` 증가로 `WebPushSettings`가 즉시 재조회됩니다.
     - `/stats`에서 `StageCollectionReportExporter`에 `key={reportArtistId}`를 부여하고, 가수 변경/에러 시 이전 리포트와 PNG 버튼을 비우며, 리포트 API가 빈 문자열·외부 URL 썸네일을 건너뛰고 로컬/스트림 썸네일을 선택하도록 수정했습니다.
  5. **같은 곡 다른 무대 라벨·날짜 비교 개선 (#14 — `lib/stage-next.ts`)**: `watchState === undefined`(게스트/공유 화면)에서는 `"같은 가수의 다른 영상"` 중립 라벨을 사용하고, 제목/메모에 방송일이 없을 때 `recordedAt` 날짜를 보조 비교에 반영했습니다.
  6. **UI 토큰·고정 배너 겹침·도감 대기열·온보딩 ID (#15, #16, #17 — `WorkCenter.module.css`, `PwaInstallPrompt.module.css`, `app/discover/stages/page.tsx`, `report/route.ts`, `ArtistOnboardingCard.tsx`, `MediaGrid.tsx`)**:
     - 알림 배지 글자색을 `--primary-ink`로 교정하고, `PwaInstallPrompt`를 데스크톱 좌측 하단(모바일 미니 플레이어 활성 시 상단 이동)으로 배치해 겹침을 해소했습니다.
     - 무대 도감/리포트의 `DownloadJob` 조회를 일반 사용자에게 본인 `userId` 범위로 제한했습니다.
     - `ArtistOnboardingCard`에 `useId()`를 적용해 DOM ID 중복을 없애고, 다이얼로그 저장 시 홈 인라인 카드도 함께 닫히도록 연결했습니다.
- **검증 결과**:
  - `node --test tests/share-links.test.cjs tests/stage-next.test.cjs tests/artist-onboarding.test.cjs tests/stage-collection-report.test.cjs tests/stage-guide.test.cjs tests/pwa-install.test.cjs tests/web-push.test.cjs tests/work-center-feed.test.cjs`: **29개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `npm run build`: **성공 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**

---

## [2026-12-18] 새 영상 알림 재생 직행 연결 및 감사 Critical·High(1~7번) 보안·알림·구독 동기화 수정

- **대상 파일**:
  - `lib/work-center-feed.ts`, `lib/web-push.ts`
  - `lib/media-db.ts`, `lib/person-collection.ts`, `lib/stage-guide-store.ts`
  - `lib/share-links.ts`, `app/api/push/subscription/route.ts`, `components/WebPushSettings.tsx`
  - `components/Nav.tsx`, `components/WorkCenterUnreadSync.tsx`, `components/WorkCenterDialog.tsx`
  - `tests/work-center-feed.test.cjs`, `tests/web-push.test.cjs`, `tests/share-links.test.cjs`, `tests/pwa-install.test.cjs`
- **원인 및 수정 내용**:
  1. **새 영상 알림 클릭 시 재생 화면 직행 (`lib/work-center-feed.ts`, `lib/web-push.ts`)**:
     - `artist-new` 알림 `href`가 `/persons/[id]`로 고정되어 있던 문제를 수정해, 새 영상이 1건이면 `/play/[id]`, 여러 건이면 `/play/[최신id]?person=[가수명]`(해당 가수 최신순 재생)으로 바로 이동하도록 변경했습니다.
     - 알림 객체에 `artistId`를 포함하고 `lib/web-push.ts`의 `matchesSelectedArtist`가 `artistId` → `id` 접두사 → `href` 순으로 판별하며, 단일 웹 푸시 이벤트의 `url`도 해당 안전 경로로 연결했습니다.
  2. **웹 푸시 발송 배선 및 상태 분리 (`lib/web-push.ts`, `lib/media-db.ts`, `lib/person-collection.ts`, `lib/stage-guide-store.ts`)**:
     - 호출처가 없던 `sendWebPushDigestForUser`를 위해 `triggerWebPushDigestsForArtist`를 추가하고, 새 영상 등록(`createMediaWithRelations`), 자동 수집 등록·승인(`decideCandidates`·`runCollection`), 미보유 무대 확정(`storeStageConfirmation`) 시 비동기 발송을 연결했습니다.
     - `sendWebPushDigestForUser` 내부에서 `secretMode: false`를 강제하고, 발송 대상이 있는데 모두 실패(`delivered === 0`)한 경우 `"failed"` 상태를 반환하도록 분리했습니다.
  3. **푸시 엔드포인트 SSRF 차단 (`lib/web-push.ts`)**:
     - `isValidPushEndpoint`가 `validateExternalMediaUrl(..., { httpsOnly: true })`로 루프백·사설망·Tailscale(`100.64.x.x`)·로컬 호스트 및 비표준 포트(`443` 외)를 차단하도록 강화하고, `defaultTransport()`에 `redirect: "error"`와 `AbortSignal.timeout(10_000)`을 추가했습니다.
  4. **공유 링크 발급 시 타인 시크릿 영상 존재 여부 노출 차단 (`lib/share-links.ts`)**:
     - `createManagedShareLink`에서 `userId`까지 조회해 `canViewMedia(user, media)`가 거짓인 경우 `hidden`(403) 대신 `not_found`(404)를 반환하도록 수정했습니다.
  5. **로그아웃 시 푸시 구독 정리 레이스 컨디션 해소 (`components/Nav.tsx`)**:
     - `cleanupPwaOnLogout()`(최대 2.5초 타임아웃 가드)을 먼저 완료한 뒤 `POST /api/auth/logout`을 호출해 세션 만료 `401`로 서버 구독 정리가 누락되는 문제를 해결했습니다.
  6. **기기 구독 해제 API 전체 오삭제 방지 및 설정 UI 동기화 (`app/api/push/subscription/route.ts`, `components/WebPushSettings.tsx`)**:
     - `DELETE /api/push/subscription`에서 `all !== true`인데 `endpoint`가 비어 있으면 `400`을 반환하도록 차단했습니다.
     - `WebPushSettings`에서 `"모든 기기 끄기"` 시에도 현재 브라우저 구독(`sub.unsubscribe()`)을 해제하고, 모든 `fetch` 응답의 `res.ok`를 확인하며, 남은 기기가 0대이면 `enabled: false`로 동기화합니다.
  7. **알림 배지 재동기화 및 다운로드 시스템 알림 클릭 이동 (`components/WorkCenterUnreadSync.tsx`, `components/WorkCenterDialog.tsx`, `components/Nav.tsx`)**:
     - `WorkCenterUnreadSync`가 탭 전환(`visibilitychange`), 창 포커스(5초 스로틀), 다운로드 완료(`onDownloadDone`) 시 `/api/work-center/feed`를 다시 조회하도록 개선했고, `WorkCenterDialog`는 읽음 처리 실패 시 오류 안내를 표시합니다.
     - `Nav.tsx`의 다운로드 완료 시스템 알림(`Notification`) 클릭 시 창 포커스 후 `/play/[mediaId]`로 이동하도록 연결했습니다.
- **검증 결과**:
  - `node --test tests/web-push.test.cjs tests/work-center-feed.test.cjs tests/share-links.test.cjs tests/pwa-install.test.cjs tests/downloads-polling.test.cjs tests/stage-guide.test.cjs`: **23개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `npm run build`: **성공 (exit 0)**
  - `git diff --check`: **통과 (exit 0)**

---

## [2026-12-18] 모바일 '크기 작게'와 '보통' 동일 표시 추가 원인 수정 (`compact-home.css`, `WatchShelf`, 홈 설정 즉시 반영)

- **대상 파일**: `app/compact-home.css`, `components/HomeArchive.module.css`, `app/globals.css`, `components/MediaGrid.tsx`, `tests/compact-home.test.cjs`
- **원인 및 수정 내용**:
  - **홈 화면 가로 줄(`data-rail-size`) 명시도·셀렉터 충돌**:
    - `components/WatchShelf.module.css`의 `.rail:global(.continue-list)`가 `grid-auto-columns: clamp(9.1rem, 30%, 13rem)`을 직접 고정하고 있었고, `app/compact-home.css`는 `[data-rail-size="medium"]`에만 `grid-auto-columns`를 지정하고 `small`/`large`는 모바일 미디어쿼리에서 `--continue-columns` 변수만 바꿔 `WatchShelf.module.css` 규칙을 이기지 못했습니다(모바일에서 `작게`가 `보통`과 거의 같은 2열 너비로 고정).
    - `새 영상` 등 `.media-row-list`도 `medium`만 `--home-columns` 등분 공식을 적용하고 있어 `small`에서 `HomeArchive.module.css`의 `clamp(...)`와 화면 폭이 겹쳐 `보통`과 구별이 약했습니다.
    - `app/compact-home.css`에서 `[data-rail-size]` 공통 규칙으로 통합해 `grid-auto-columns`를 `--rail-columns` 기반으로 계산하고, `small`은 `calc(var(--home-columns) + 1)`(모바일 3열, 580px+ 4열, 900px+ 5열, 1160px+ 6열)과 좁은 간격(`clamp(.375rem, .85vw, .7rem)`), `large`는 `max(1, var(--home-columns) - 1)`(모바일 1열)로 `WatchShelf.module.css`와 `HomeArchive.module.css`를 모두 우선하도록 수정했습니다. 모바일 `small` 카드 본문 여백과 제목/인물/이어보기 메타 글자 크기도 3열 폭에 맞게 축소했습니다.
    - `components/HomeArchive.module.css`의 `small`/`large` 규칙도 `:global(.media-row-list)`와 `:global(.continue-list)` 모두에 적용되도록 확장하고 `small` 최소 폭을 `6.25rem, 28vw`로 낮췄습니다.
  - **홈 화면 설정 저장 직후 즉시 반영**:
    - `components/MediaGrid.tsx`에서 `HomePreferencesControl`의 `onSave`가 `router.refresh()`만 호출해 서버 재응답 전까지 이전 `data-rail-size`가 남던 문제를 `savedHomePreferences` 로컬 상태로 즉시 반영되도록 수정했습니다.
  - **보관함 가로/폴더블 구간(`.media-grid.is-small`) 보완**:
    - `app/globals.css`의 기본 `.media-grid.is-small` 최소 열 폭을 `200px`에서 `180px`(`gap: 0.85rem`)으로 조정해 641px~768px 구간에서도 `보통`(2열)과 구분되는 3열이 유지되도록 했고, `640px` 이하 3열 카드 여백·폰트를 한 번 더 정리했습니다.
  - `tests/compact-home.test.cjs`에 통합 `[data-rail-size]` 공식, `HomeArchive.module.css` 양쪽 레일 적용, `globals.css` `180px` 규칙 검증을 보강했습니다.
- **검증 결과**:
  - `node --test tests/compact-home.test.cjs tests/ui-theme.test.cjs tests/media-card-ui.test.cjs`: **27개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - `npm run build`: **성공 (exit 0)**

---

## [2026-12-18] 모바일 '크기 작게' 보기(3열 격자·홈 작은 카드) 미축소 수정

- **대상 파일**: `app/globals.css`, `components/HomeArchive.module.css`, `app/compact-home.css`, `tests/compact-home.test.cjs`
- **원인 및 수정 내용**:
  - `app/globals.css`의 `@media (max-width: 640px)`에서 기본(`.media-grid`, 보통)과 `.media-grid.is-small`(작게)이 둘 다 2열(`repeat(2, minmax(0, 1fr))`)로 지정돼 있고, `@media (max-width: 380px)`에서는 오히려 `.media-grid.is-small`이 1열(`minmax(0, 1fr)`)로 덮어쓰여 모바일에서 '작게'로 바꿔도 카드가 작아지지 않았습니다.
  - 홈 화면의 `[data-rail-size="small"]` 가로 줄도 최소 폭이 `10rem`(160px)으로 잡혀 모바일 보통 크기(2열)와 차이가 거의 없었고, `나의 시청(.continue-list)`은 모바일에서 `--continue-columns: 2`로 고정돼 있었습니다.
  - `app/globals.css`: `640px` 및 `380px` 이하에서 `.media-grid.is-small`이 `repeat(3, minmax(0, 1fr))` 3열로 줄어들고(340px 이하 초소형 화면에서만 2열), 3열 카드 본문 여백·제목·인물·메타 폰트를 컴팩트하게 조정했습니다.
  - `components/HomeArchive.module.css` & `app/compact-home.css`: 홈 `[data-rail-size="small"]` 가로 줄 폭을 `clamp(7rem, 29vw, 12rem)`으로 낮추고, 모바일 `[data-rail-size="small"] .continue-list`는 3열(`--continue-columns: 3`), `large`는 1열로 연동했습니다.
  - `tests/compact-home.test.cjs`에 모바일 '크기 작게' CSS 회귀 테스트를 추가했습니다.
- **검증 결과**:
  - `node --test tests/compact-home.test.cjs`: **8개 전부 통과**
  - `npm run lint`: **0 errors** (기존 `.cjs` 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - `npm run build`: **성공 (exit 0)**

---

## [2026-12-18] 인수인계서 5·6·7단계 구현 (관리형 공유 링크·모바일 PWA 설치·선택형 웹 푸시)

- **대상 파일**:
  - **5단계(관리형 공유 링크와 저장 동선)**: `lib/share-links.ts` (신규), `app/api/share-links/route.ts` (신규), `app/api/share-links/[id]/route.ts` (신규), `app/api/stream/route.ts`, `app/s/[token]/page.tsx` (신규), `app/s/[token]/page.module.css` (신규), `components/ShareWatchLaterAction.tsx` (신규), `components/ShareSceneButton.tsx`, `app/globals.css`, `tests/share-links.test.cjs` (신규)
  - **6단계(모바일 설치 안내 및 최소 안전 SW)**: `public/sw.js` (신규), `lib/pwa-install.ts` (신규), `components/PwaInstallPrompt.tsx` (신규), `components/PwaInstallPrompt.module.css` (신규), `components/FavoriteButton.tsx`, `components/WatchLaterButton.tsx`, `app/layout.tsx`, `components/Nav.tsx`, `tests/pwa-install.test.cjs` (신규)
  - **7단계(사용자 선택형 웹 푸시)**: `lib/web-push-crypto.ts` (신규), `lib/web-push.ts` (신규), `app/api/push/route.ts` (신규), `app/api/push/subscription/route.ts` (신규), `components/WebPushSettings.tsx` (신규), `components/WebPushSettings.module.css` (신규), `app/settings/page.tsx`, `tests/web-push.test.cjs` (신규)
- **원인 및 수정 내용**:
  1. **5단계 — 관리형 공유 링크와 저장 동선**:
     - 로그인 사용자가 공개(비숨김·미삭제) 영상에 대해 만료 기간(`24h`/`7d`/`30d`/`none`)·관련 영상 노출 여부(기본 꺼짐)를 지정한 예측 불가 토큰 링크(`/s/[token]`)를 발급·조회·해제할 수 있도록 구현함(시크릿·휴지통 영상 발급 및 시크릿 권한 전파 차단).
     - `/api/stream?share=...`가 매 요청마다 토큰 만료/해제 및 대상 영상의 공개 상태를 재검증하고, 다른 영상 ID 접근 시 `404`로 차단함.
     - `/s/[token]`에서 로그인 전후 **나중에 보기**(`PUT /api/watch-later/[mediaId]`)를 공용 보관함 중복 없이 1회 저장하고, 가입이 닫힌 서버에서는 가입 유도를 숨김. 기존 `/v/[id]`·`/play/[id]` 공개 주소는 호환을 위해 별도 유지되며 메신저 캐시/비공개 주소 안내 문구를 표시함.
  2. **6단계 — 모바일 설치 안내 및 최소 안전 서비스 워커**:
     - `public/sw.js`는 `/manifest.webmanifest`, `/icon-192.png`, `/icon-512.png`, `/apple-icon.png`만 다루고 `/api/*`·`Range` 요청·HTML 내비게이션은 오프라인 캐시 대상에서 완전히 제외함.
     - 첫 즐겨찾기 또는 나중에 보기 추가 성공 후, 지원되는 HTTPS 환경이면서 미설치·미닫힘 상태일 때만 1회 설치 안내 배너(`PwaInstallPrompt`)를 노출함(알림 권한 분리). 로그아웃 시 `cleanupPwaOnLogout()`으로 SW 캐시 정리 및 현재 기기 푸시 구독을 해제함.
  3. **7단계 — 사용자 선택형 웹 푸시**:
     - 외부 패키지 없이 Node.js 내장 `crypto`로 VAPID ES256 JWT(RFC 8292) 및 `aes128gcm` 페이로드 암호화(RFC 8291)를 구현함.
     - 기본 상태는 꺼짐이며, 설정(`/settings#web-push-settings`)에서 관심 가수와 알림 종류를 선택한 뒤 직접 기기를 등록할 때만 권한을 요청함.
     - 3단계 소식 이벤트를 재사용해 하루 최대 1회 비민감 요약만 전송하고, 발송 직전 팔로우 재검사, `sentEventIds` 중복 방지, `404`/`410` 만료 구독 자동 정리, 계정 전환 시 동일 기기 endpoint 이전 계정 제거를 적용함.
- **검증 결과**:
  - `node --test tests/share-links.test.cjs tests/pwa-install.test.cjs tests/web-push.test.cjs tests/stream.test.cjs tests/secret-mode.test.cjs tests/work-center-feed.test.cjs tests/playback-regressions.test.cjs tests/artist-onboarding.test.cjs tests/stage-guide.test.cjs tests/stage-next.test.cjs tests/stage-collection-report.test.cjs`: **55개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - `npm run build`: **성공 (exit 0, Next.js 16.2.7 프로덕션 빌드 완료)**

---

## [2026-12-18] 알림창 자동 수집 검토 건수 불일치 및 이동 경로(`/manage?collection=...`) 수정

- **대상 파일**: `lib/work-center-feed.ts`, `app/manage/page.tsx`, `components/TaxonomyManager.tsx`, `tests/work-center-feed.test.cjs`
- **원인 및 수정 내용**:
  - `lib/person-collection.ts`의 `collectionOverview`/`collectionStatus`는 현재 규칙(`PersonCollectionRule`)과 일치하는(`override=1` 또는 `format` 및 `stage`/`stageFilter` 일치) 항목만 검토 대기(`waiting`)로 집계하지만, `lib/work-center-feed.ts`의 `listPendingReviewNotifications`는 규칙 조건 없이 `status = 'review'` 전체 행을 세어 예전 규칙의 잔여 후보까지 함께 표시(예: 실제 2건인데 10건으로 표기)되고 있었습니다.
  - 또한 자동 수집 검토 알림이 `/persons/[id]` 인물 페이지로 이동해 바로 검토 화면으로 이어지지 않았습니다.
  - `listPendingReviewNotifications`에서 `PersonCollectionRule`과 조인해 `collectionOverview`와 동일한 규칙 일치(`matchesRule`) 조건으로 `GROUP BY` 집계하고, 알림 링크를 `/manage?collection=${encodeURIComponent(personId)}`로 변경했습니다.
  - `app/manage/page.tsx`와 `components/TaxonomyManager.tsx`가 `?collection=<personId>` 쿼리를 받아 해당 인물의 `PersonCollection` 검토 창을 바로 열도록 연결하고, `tests/work-center-feed.test.cjs` 회귀 테스트를 보강했습니다.
- **검증 결과**:
  - `node --test tests/work-center-feed.test.cjs tests/person-collection.test.cjs`: **12개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - `npm run build`: **성공 (exit 0)**

---

## [2026-12-18] 관심 가수 온보딩 카드 이미지 오버플로우 및 버튼 클릭 불가 수정

- **대상 파일**: `components/ArtistOnboardingCard.tsx`, `components/ArtistOnboardingCard.module.css`, `tests/artist-onboarding.test.cjs`
- **원인 및 수정 내용**:
  - `PersonAvatar` 내부의 Next.js `<Image fill />`(`position: absolute; inset: 0`)은 전역 `.avatar.has-photo`의 `position: relative; overflow: hidden;`에 의존하는데, `ArtistOnboardingCard.tsx`가 `PersonThumbnail`에 `styles.avatar`만 전달하고 `ArtistOnboardingCard.module.css`의 `.avatar`에 `position: relative; overflow: hidden;`이 없어 가수 사진이 카드/화면 전체로 확대되어 가수 목록과 버튼을 가리고 있었습니다.
  - `ArtistOnboardingCard.tsx`의 `PersonThumbnail`에 `className={\`avatar \${styles.avatar}\`}`를 전달하고, `ArtistOnboardingCard.module.css`의 `.card`, `.artistCard`, `.avatar`에 `position: relative; overflow: hidden;` 및 `.avatar img { object-fit: cover; }`를 명시해 이미지가 원형 아바타 안에만 격리되도록 수정했습니다.
  - 또한 0명 선택 시 버튼이 비활성화 상태임을 즉시 알 수 있도록 버튼 문구(`가수를 1명 이상 선택하세요` → 선택 시 `내 취향으로 시작하기 (N명)`)와 `title` 안내를 보강했습니다.
  - `tests/artist-onboarding.test.cjs`에 아바타 격리 클래스 및 CSS 규칙 회귀 테스트를 추가했습니다.
- **검증 결과**:
  - `node --test tests/artist-onboarding.test.cjs tests/home-feed.test.cjs`: **15개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - `npm run build`: **성공 (exit 0)**

---

## [2026-12-18] 인수인계서 1·2·4·3·8단계 구현 (관심 가수 온보딩·도감 수집률·다음 무대 연결·알림 소식·수집 리포트 PNG)

- **대상 파일**:
  - **1단계(관심 가수 선택과 첫 추천)**: `lib/artist-follow.ts`, `lib/artist-onboarding.ts` (신규), `app/api/discover/artist-onboarding/route.ts` (신규), `components/ArtistOnboardingCard.tsx` (신규), `components/ArtistOnboardingCard.module.css` (신규), `lib/home-feed.ts`, `components/LibraryPage.tsx`, `components/PersonStories.tsx`, `components/MediaGrid.tsx`, `app/settings/page.tsx`, `tests/artist-onboarding.test.cjs` (신규)
  - **2단계(무대 도감 수집 현황)**: `lib/stage-guide.ts`, `app/discover/stages/page.tsx`, `app/discover/stages/StageGuideControls.tsx`, `app/discover/stages/StageGuide.module.css`, `tests/stage-guide.test.cjs`
  - **4단계(시청 이후 같은 곡 무대 연결)**: `lib/stage-next.ts` (신규), `app/play/[id]/page.tsx`, `app/play/compact-page.css`, `tests/stage-next.test.cjs` (신규)
  - **3단계(기존 알림창에 개인 소식 추가)**: `lib/stage-guide-store.ts`, `lib/work-center-feed.ts` (신규), `app/api/work-center/feed/route.ts` (신규), `components/WorkCenterUnreadSync.tsx` (신규), `components/WorkCenter.tsx`, `components/WorkCenterDialog.tsx`, `components/WorkCenter.module.css`, `tests/work-center-feed.test.cjs` (신규)
  - **8단계(수집 리포트와 이미지 내보내기)**: `lib/stage-collection-report.ts` (신규), `app/api/discover/stages/report/route.ts` (신규), `components/StageCollectionReportExporter.tsx` (신규), `components/StageCollectionReport.module.css` (신규), `app/stats/page.tsx`, `tests/stage-collection-report.test.cjs` (신규)
- **원인 및 수정 내용**:
  1. **1단계 — 관심 가수 선택과 첫 추천**:
     - `isNewAccountForArtistOnboarding`으로 시청 기록(`WatchProgress`)·홈 설정(`HOME_PREFERENCES`)·팔로우(`ArtistFollow`)·온보딩 이력이 모두 없고 선택 가능한 가수가 1명 이상인 완전히 새 계정에만 홈 상단 온보딩 카드(`ArtistOnboardingCard`)를 자동 노출함.
     - 검색·권장 3명(1명 이상 선택 가능)·`PUT`/`DELETE /api/persons/[id]/follow` 명시적 상태 저장·부분 실패 시 성공 항목 유지 및 실패 항목만 재시도·`나중에 선택` 건너뛰기를 계정별 `ONBOARDING_ARTISTS:{userId}`로 저장하고, 설정(`/settings#artist-onboarding-settings`) 및 홈 `인물별 보기`에서 언제든 다시 열 수 있게 함.
     - `buildHomeFeed`의 `hero`(오늘의 한 장) 후보 우선순위를 `고정 가수(pinnedArtistId)` → `관심 가수(followedArtistIds)` → `기존 추천` 순으로 확장하고, 빈 보관함에서는 비관리자에게 폴더 가져오기 동선을 노출하지 않도록 분기함.
  2. **2단계 — 무대 도감 수집 현황**:
     - `lib/stage-guide.ts`에 `summarizeStageCollection`과 `filterMissingStageWeeks`를 추가해 페이지네이션/필터 이전의 전체 주차 기준으로 `확인된 무대 수집률 % · 보유 / 확인 · 미보유 (대기)`와 방송별 접이식 현황을 표시함.
     - `미보유만 보기(missing=1)` 적용 시 미보유가 0건인 주간 행을 숨기고 `pageCount`를 재계산하되 상단 수집률 분모/분자는 전체 확인 기준을 유지함. 확인 0건 시 `아직 확인된 무대가 없습니다`와 검색 동선을 표시함.
  3. **4단계 — 시청 이후 같은 곡의 다른 무대 연결**:
     - `pickStageNextRecommendations`로 재생 화면 `다음 영상` 영역 상단에 최대 3개 무대 제안을 추가함: 1순위 `같은 곡 · 다른 무대`(이미 본 `watched` 무대 포함, 날짜·방송명·썸네일 표시) → 2순위 `같은 가수 · 안 본 영상` → 3순위 기존 `pickSimilarMedia`, 현재 영상 및 중복 원본 URL 제외.
     - 링크에 `listQuery`를 그대로 유지해 도감 `return` 경로를 보존하며, 기존 재생목록·이전/다음·반복·자동재생·이어보기·PiP 동작은 변경하지 않음.
  4. **3단계 — 기존 알림창에 개인 소식 추가**:
     - 헤더 종 버튼 1개를 유지한 채 `WorkCenterDialog`를 `내 소식` / `작업` 탭으로 분리하고, `/api/work-center/feed`를 기존 `/api/work-center`와 격리해 소식 조회 오류가 작업 센터 및 재시도를 막지 않게 함.
     - `ARTIST_FOLLOW_META:{userId}`로 최초 구독 기준 시각을 기록해 첫 구독 시 과거 영상이 한꺼번에 쏟아지지 않게 하고, 관심 가수 새 영상은 가수별로 묶고(`/persons/[id]`), 새로 확인된 미보유 무대는 도감 상태로 재검사해(`/discover/stages?...&missing=1`), 자동 수집 검토는 관리자(`ADMIN`)에게만 노출함. 읽음 상태는 계정별 `WORK_CENTER_FEED_READ:{userId}`로 관리함.
  5. **8단계 — 수집 리포트와 이미지 내보내기**:
     - `buildStageCollectionReport`가 2단계 집계 결과를 재사용해 계정명·프로필·NAS 경로·숨김 기록·외부 URL을 제외한 공개 요약만 구성하고, `renderStageCollectionCard`가 브라우저 Canvas에서 `1080×1350` 라이트/다크 PNG 카드를 로컬 생성(미리보기·확대 보기·PNG 저장, 자동 업로드 없음)하도록 구현함.
- **검증 결과**:
  - `node --test tests/artist-onboarding.test.cjs tests/home-feed.test.cjs tests/stage-guide.test.cjs tests/stage-guide-scan.test.cjs tests/stage-guide-add.test.cjs tests/stage-next.test.cjs tests/playback-regressions.test.cjs tests/work-center-feed.test.cjs tests/downloads-polling.test.cjs tests/nav-code-split.test.cjs tests/stage-collection-report.test.cjs tests/stats-recap.test.cjs`: **77개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과 (exit 0)**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **통과 (exit 0)**
  - `npm run build`: **성공 (exit 0, Next.js 16.2.7 프로덕션 빌드 완료)**

---

## [2026-12-18] yt-dlp Node.js 런타임 자동 전달(403 해결) 및 다운로드 중 중복 실행·버튼 방지

- **대상 파일**: `lib/downloader.ts`, `lib/download-queue.ts`, `app/api/media/route.ts`, `app/api/media/metadata/route.ts`, `app/api/media/[id]/redownload/route.ts`, `components/UpgradeToLocalButton.tsx`, `components/EditMediaForm.tsx`, `app/add/page.tsx`, `tests/stream-cancellation.test.cjs`, `tests/download-queue.test.cjs`
- **원인 및 수정 내용**:
  1. **`yt-dlp` YouTube 403 Forbidden 해결 (`lib/downloader.ts`)**:
     - 최신 `yt-dlp`가 YouTube JS 챌린지 해독 시 기본으로 `deno`만 활성화해 `deno`가 없는 PC에서 `No supported JavaScript runtime could be found` 경고와 함께 `HTTP Error 403: Forbidden`이 발생함.
     - `ytDlpJsRuntimeArgs()` 헬퍼를 추가해 서버의 Node.js 실행 경로(`--js-runtimes node:${process.execPath}`)를 `--dump-json`, 본 다운로드 `spawn`, 썸네일 폴백 `yt-dlp` 호출에 모두 전달하도록 수정(Deno 별도 설치 불필요).
  2. **동일 영상 중복 대기열 차단 강화 (`lib/download-queue.ts`, `app/api/media/route.ts`, `app/api/media/metadata/route.ts`)**:
     - `findActiveDownloadByUrl()`을 추가해 `youtube.com/watch?v=...`와 `youtu.be/...?si=...`처럼 URL 형식이 달라도 `getYouTubeVideoId`가 같으면 대기·진행 중(`QUEUED`/`RUNNING`) 중복으로 판별하도록 개선.
     - `/api/media` POST는 동일 영상이 대기/진행 중일 때 `409`를 반환하고, `/api/media/metadata`는 권한 내 활성 작업이 있으면 `activeJob`을 함께 응답함.
  3. **다운로드 중 중복 버튼/창 방지 및 진행 상태 동기화 (`components/UpgradeToLocalButton.tsx`, `components/EditMediaForm.tsx`, `app/add/page.tsx`, `app/api/media/[id]/redownload/route.ts`)**:
     - `UpgradeToLocalButton`과 `EditMediaForm`이 전역 `useDownloads` 대기열과 `/api/media/[id]/redownload`의 `stage`를 함께 구독해, 페이지를 새로 열거나 다른 위치(더보기 메뉴·편집 화면)로 이동해도 이미 진행·대기 중인 작업이 있으면 다운로드 버튼을 비활성화하고 현재 단계·진행률·취소 버튼을 표시함.
     - `/add` 화면에서도 입력 URL과 일치하는 `matchedActiveJob`(또는 `preview.activeJob`)이 있으면 안내 배너를 띄우고 `다운로드 시작` 버튼을 비활성화함.
  4. **회귀 테스트 (`tests/stream-cancellation.test.cjs`, `tests/download-queue.test.cjs`)**:
     - `ytDlpJsRuntimeArgs` 및 `downloadMedia` 인자 전달 검증, `findActiveDownloadByUrl` 유튜브 ID 중복 감지 검증, 프론트엔드 중복 방지 가드 회귀 테스트 추가.
- **검증 결과**:
  - `node --test tests/stream-cancellation.test.cjs tests/download-queue.test.cjs tests/media-storage.test.cjs tests/downloads-polling.test.cjs tests/playback-regressions.test.cjs tests/external-media.test.cjs tests/secret-mode.test.cjs`: **65개 전부 통과**
  - `npx tsc --noEmit`: **통과**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **이상 없음**
  - `npm run build`: **성공**

---

## [2026-12-18] 인수인계서(`mediaArchive-implementation-handoff.md`) 쉬운 그림 HTML 가이드 작성

- **대상 파일**: `docs/Handoff_Easy_Guide.html`
- **작업 내용**:
  - `mediaArchive-implementation-handoff.md`의 8단계 계획과 실제 코드 대조 시 결정이 필요한 6가지 포인트를 비유, 인라인 SVG 다이어그램(전체 로드맵, HTTP/HTTPS 환경 비교), 화면 UI 미니 목업(홈 추천, 도감 수집률 및 미보유만 보기 A/B안, 알림창·소식 분리, 다음 영상 3칸 구성), 단계 필터 탭, 결정 문구 자동 생성기로 정리한 오프라인 단독 HTML 문서를 작성함.
- **검증 결과**:
  - Node 검증 스크립트로 HTML/SVG 태그 균형(SVG 2건) 및 인라인 `<script>` 문법(`vm.Script`) 검증 통과.
  - `git diff --check`: 이상 없음.

---

## [2026-12-18] 즐겨찾기 버튼 흰색 하트 충돌 수정 + 다운로드 병합/이동 단계 표시 및 NAS 로컬 임시 병합 최적화

- **대상 파일**: `public/themes/chiikawa.css`, `public/themes/dragonball.css`, `lib/downloader.ts`, `lib/download-queue.ts`, `app/api/downloads/route.ts`, `lib/use-downloads.ts`, `components/DownloadList.tsx`, `components/WorkCenterDialog.tsx`, `tests/ui-theme.test.cjs`, `tests/download-queue.test.cjs`, `tests/stream-cancellation.test.cjs`
- **원인 및 수정 내용**:
  1. **즐겨찾기 버튼(`.play-actions .fav-btn`) 흰 배경/흰 글자·하트 충돌 (`public/themes/chiikawa.css`, `public/themes/dragonball.css`)**:
     - 재생 화면 `.play-actions .fav-btn`의 글자/하트 색은 `--primary-ink`(`#ffffff`)인데, `FavoriteButton`의 `.btn-secondary` 클래스 때문에 `[data-theme="chiikawa"] .btn-secondary:not(:disabled,[aria-pressed=true])`(명시도 `0,3,0`)가 배경을 `#fffdf8`(흰색 계열)으로 덮어써서 흰색 하트·텍스트가 보이지 않던 문제를 `:not(:disabled,[aria-pressed=true],.fav-btn)`로 제외해 해결함(`dragonball.css`도 동일하게 제외).
  2. **다운로드 100% 이후 병합·저장소 이동·마무리 단계 표시 (`lib/downloader.ts`, `lib/download-queue.ts`, `app/api/downloads/route.ts`, `lib/use-downloads.ts`, `components/DownloadList.tsx`, `components/WorkCenterDialog.tsx`)**:
     - `DownloadStage` (`"downloading" | "merging" | "transferring" | "finalizing"`)와 `detectYtDlpStage()`를 추가해 `[Merger]` / `[ExtractAudio]` / `[Fixup*]` / `[VideoRemuxer]` / `[ffmpeg]` 및 폴백 병합, 저장소 복사, DB 등록 단계를 실시간 추적.
     - `DownloadList`와 `WorkCenterDialog`에서 `100.0% 다운로드 중` 고정 대신 **`영상·음성 병합 중`**, **`저장소로 이동 중` (복사 % 표시)**, **`마무리 중`**을 구분해 표시함.
  3. **NAS 저장소 다운로드 시 로컬 임시 폴더 스테이징 및 진행률 보고 (`lib/downloader.ts`)**:
     - 저장 대상이 네트워크 공유 경로(`isNetworkPath(mediaDir)`)일 때 `pickDownloadWorkRoot()`로 로컬 임시 폴더(`os.tmpdir()/media-archive-downloads`)의 가용 용량을 확인해 충분하면 로컬에서 다운로드·`ffmpeg` 병합을 먼저 마친 뒤 `copyFileWithProgress()`로 NAS에 최종 파일 1회만 원자적(`.tmp-*` → rename)으로 복사하도록 개선(여유 부족 시 기존처럼 NAS 임시 폴더로 안전 폴백).
  4. **회귀 테스트 (`tests/ui-theme.test.cjs`, `tests/download-queue.test.cjs`, `tests/stream-cancellation.test.cjs`)**:
     - 테마 `.fav-btn` 예외 규칙 검증, `getDownloadStage`·`/api/downloads` 단계 노출 검증, `detectYtDlpStage` / `pickDownloadWorkRoot` / `copyFileWithProgress` 단위 테스트 추가.
- **검증 결과**:
  - `node --test tests/ui-theme.test.cjs tests/download-queue.test.cjs tests/stream-cancellation.test.cjs tests/media-storage.test.cjs tests/downloads-polling.test.cjs tests/nav-code-split.test.cjs`: **42개 전부 통과**
  - `npx tsc --noEmit`: **통과**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **이상 없음**
  - `npm run build`: **성공**

---

## [2026-12-17] 모바일 스크롤 잠김·오버레이 잘림·드로어 잠금 미해제 전수 점검 6건 수정

- **대상 파일**: `components/RadialMindmap.module.css`, `components/RadialMindmap.tsx`, `components/PlayMoreMenu.tsx`, `app/globals.css`, `components/VideoPlayer.tsx`, `components/Nav.tsx`, `components/FourCutExporter.module.css`, `app/compact-playback.css`, `tests/playback-regressions.test.cjs`, `tests/mindmap-layout.test.cjs`
- **원인 및 수정 내용**:
  1. **모바일 마인드맵 일반 모드 세로 스크롤 잠김 (`RadialMindmap.module.css`, `RadialMindmap.tsx`)**: 비전체화면 `.viewport` 및 내부 버튼/링크에도 `touch-action: none`과 1손가락 포인터 캡처가 적용되어 모바일에서 마인드맵 영역을 지나 세로로 스크롤하기 어려웠음. 일반 모드는 `touch-action: pan-y`로 변경하고 비전체화면 단일 터치 드래그를 건너뛰어 페이지 세로 스크롤을 통과시키며, 2손가락 핀치 줌·이동과 전체화면(`.wrap.fullscreen`의 `touch-action: none`) 1손가락 2D 이동은 그대로 유지함.
  2. **모바일 재생 화면 `더보기` 메뉴 스크롤 누락·`z-index` 가림 (`PlayMoreMenu.tsx`, `app/globals.css`)**: `.play-more-menu`가 `.persistent-player`(`z-index: 2`) 내부에 `position: absolute`로 렌더링되고 `overflow-y: auto` 및 `[hidden] { display: none; }` 규칙이 누락되어 좁은 화면에서 항목이 테두리 밖으로 넘치거나 `.header`/`.mobile-tabbar` 뒤에 가릴 수 있었음. `document.body` 포털 + `position: fixed; z-index: 120; overflow-y: auto; overscroll-behavior: contain;`으로 변경하고 `scroll` 시 위치 재계산 및 외부 클릭 판정(`menuRef` 포함)을 보강함.
  3. **본문 인라인 패널 스크롤 단절 (`app/globals.css`)**: 페이지 흐름 안에 배치되는 `.lyrics-lines`와 모바일(`<= 640px`) `position: static` 상태의 `.library-subtitle-panel`에서 `overscroll-behavior: contain`을 제거해 끝까지 스크롤한 뒤 바깥 페이지로 자연스럽게 이어지도록 수정함.
  4. **로컬 영상 착장 토스트 이동 구버전 분기 정리 (`VideoPlayer.tsx`)**: 내부 스크롤이 제거된 `[data-play-panel="scenes"]`에 대해 남아 있던 `container.scrollBy` 분기를 제거하고 `panel.scrollIntoView({ behavior: "smooth", block: "start" })`로 통일함.
  5. **모바일 메뉴 드로어·프로필 메뉴 뒤로가기 미해제 (`Nav.tsx`)**: 드로어(`open`) 및 프로필 드롭다운(`menuOpen`) 상태를 현재 경로(`pathname`)에 연동해 브라우저/기기 뒤로가기 등으로 경로가 바뀌면 즉시 닫히고 `document.body.style.overflow` 잠금도 함께 해제되도록 수정함.
  6. **모바일 시트/미니플레이어 디테일 (`FourCutExporter.module.css`, `app/compact-playback.css`)**: 760px 이하 모바일 하단 시트 `.header`에 `touch-action: auto`를 복원하고, 수동 최소화 시 `.play-extras` 하단 여백을 `calc(14rem + env(safe-area-inset-bottom))`으로 확대해 미니 플레이어 뒤 가림을 해소함.
  7. **회귀 테스트 (`tests/playback-regressions.test.cjs`, `tests/mindmap-layout.test.cjs`)**: 위 6건의 스타일·컴포넌트 회귀 검증 테스트 추가.
- **검증 결과**:
  - `node --test tests/playback-regressions.test.cjs tests/mindmap-layout.test.cjs tests/player-gestures.test.cjs tests/navigation.test.cjs tests/nav-code-split.test.cjs tests/external-player-compact.test.cjs tests/ux-playback-hardening.test.cjs`: **42개 전부 통과**
  - `npx tsc --noEmit`: **통과**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **이상 없음**
  - `npm run build`: **성공**

---

## [2026-12-17] 모바일 재생 화면(유튜브 포함) 하단 패널 상하 스크롤 불가 수정

- **대상 파일**: `app/compact-playback.css`, `components/PlaybackTabs.tsx`, `components/PersistentPlayer.tsx`, `components/usePlayerGestures.ts`, `tests/playback-regressions.test.cjs`, `tests/player-gestures.test.cjs`
- **기존 문제**:
  - `components/PlaybackTabs.tsx`가 모바일에서 `--play-room`(뷰포트 잔여 높이, 일반 폰 기준 약 190px)을 계산하고 `app/compact-playback.css`가 `.play-extras`(다음 영상·댓글·정보)와 `[data-play-panel="scenes"]`(가사·장면)에 `max-height: var(--play-room, none); overflow: auto; overscroll-behavior-y: contain;`을 적용해 문서 전체 스크롤을 막음(`docScrollHeight === innerHeight`). 이로 인해 상단 영역에서 페이지 스크롤이 되지 않고 하단 좁은 박스 안에서 `display: contents` 패널과 가로 레일, 주소창 변화가 겹쳐 위아래 스크롤이 원활하지 않았음.
  - 영상 전환 시 `page-enter` 애니메이션 도중 `.persistent-player` 위치가 잡히고 `animationend` 재동기화가 없어 약 8px 겹침이 남을 수 있었고, 페이지가 아래로 스크롤된 상태에서도 `usePlayerGestures.ts`의 최소화 제스처가 아래 방향 터치 드래그를 가로챌 수 있었음.
- **수정 내용**:
  - **`app/compact-playback.css`**: 모바일 `@media (max-width: 768px)`에서 `.play-extras`와 `[data-play-panel="scenes"]`의 `max-height: var(--play-room, none)`, `overflow: auto`, `overscroll-behavior-y: contain`을 제거하고 자연스러운 페이지 전체 상하 스크롤로 전환함.
  - **`components/PlaybackTabs.tsx`**: `--play-room` 측정 `useLayoutEffect` 및 불필요한 `ref`를 제거하고 `#outfit-panel` 해시 이동은 `outfit.scrollIntoView({ block: "start" })`로 단순화함.
  - **`components/PersistentPlayer.tsx`**: `.play-page`의 `animationend` 이벤트에도 위치 재동기화(`schedulePosition`)를 연결해 `page-enter` 종료 후 `.persistent-player`가 `.persistent-player-slot`과 정확히 정렬되도록 보강함.
  - **`components/usePlayerGestures.ts`**: `(window.scrollY ?? 0) <= 2` 조건을 추가해 페이지가 아래로 스크롤된 상태에서는 최소화 스와이프가 페이지 복귀 스크롤을 가로채지 않도록 수정함.
  - **`tests/playback-regressions.test.cjs` / `tests/player-gestures.test.cjs`**: 모바일 재생 탭 패널 스크롤 제한 제거 확인 테스트 및 스크롤된 상태의 아래 드래그 보호 회귀 테스트 추가.
- **검증 결과**:
  - `node --test tests/playback-regressions.test.cjs tests/player-gestures.test.cjs tests/external-player-compact.test.cjs tests/youtube-pip.test.cjs`: **23개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **이상 없음**
  - `npm run build`: **성공**

---

## [2026-12-17] PC 크롬·엣지 유튜브 화면 속 화면(PiP) 순차 재생 자동재생 수정

- **대상 파일**: `lib/youtube-iframe-api.ts`, `lib/doc-pip.ts`, `components/ExternalMediaPlayer.tsx`, `components/VideoPlayer.tsx`, `tests/youtube-pip.test.cjs`
- **기존 문제**:
  - 유튜브 링크 영상을 PC 크롬·엣지의 문서 화면 속 화면(Document PiP)으로 볼 때, 다음 영상으로 넘어가면 기존 `/yt-pip.html` iframe과 `YT.Player`가 파괴된 뒤 새 `YT.Player`가 `autoplay: 0`으로 생성되고 사용자 클릭 없이 `playVideo()`를 호출해 브라우저 자동재생 정책에 막혀 일시정지 상태로 멈춤.
  - `ExternalMediaPlayer`의 `ENDED` 및 랜덤 재생이 문서 PiP(`pipOpenRef`)와 백그라운드 탭(`visibilityState === "hidden"`)을 감지하지 못해 5초 카운트다운을 돌렸고, 페이지 전환 중 PiP 창 보관 시간(`PIP_HANDOFF_MS`)도 4초로 짧았음.
- **수정 내용**:
  - **`lib/youtube-iframe-api.ts`**: `YTPlayerInstance` 타입에 `loadVideoById`, `cueVideoById` 추가.
  - **`lib/doc-pip.ts`**: `PIP_HANDOFF_MS`를 `4000ms` → `15_000ms`로 확대하고, `ParkedPipSession` / `takeParkedPipEntry()`를 추가해 YouTube → YouTube 전환 시 `/yt-pip.html` iframe과 활성 `YT.Player` 세션을 파괴하지 않고 인계. 로컬 `<video>` 전환(`takeParkedPipWindow`) 또는 시간 만료 시에는 기존 세션을 정리.
  - **`components/ExternalMediaPlayer.tsx`**:
    - `YouTube → YouTube` PiP 핸드오프 시 기존 iframe·플레이어를 유지한 채 `loadVideoById`로 다음 영상을 즉시 재생하고 가사·이전/다음 버튼·이벤트 핸들러(`setHandlers`)만 교체.
    - 문서 PiP 또는 숨김 탭 상태에서 `ENDED`/셔플 도달 시 5초 카운트다운 없이 즉시 다음 영상으로 이동하고 중복 `ENDED` 방지(`endedHandled`).
    - 신규 PiP 생성 시 활성 조건에 따라 `playerVars.autoplay`를 `1`로 설정하고, iframe `load` 리스너를 `src` 대입 전에 등록.
  - **`components/VideoPlayer.tsx`**: 유튜브 PiP에서 로컬 `<video>` 영상으로 이어질 때도 자동 재생되도록 `pipHandoffAutoPlayRef` 추가.
  - **`tests/youtube-pip.test.cjs`**: `doc-pip` 세션 보관/인계·정리 테스트 및 문서 PiP 순차 재생 즉시 이동 + `loadVideoById` 재사용 회귀 테스트 추가.
- **검증 결과**:
  - `node --test tests/youtube-pip.test.cjs tests/playback-regressions.test.cjs tests/external-player-compact.test.cjs tests/external-media.test.cjs tests/sleep-timer.test.cjs`: **27개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과**
  - `npm run lint`: **0 errors** (기존 `.cjs` 파일 경고 10건만 유지)
  - `git diff --check`: **이상 없음**
  - `npm run build`: **성공**

---

## [2026-12-17] 보관함 탐색(`/discover/archive`) 상단 메뉴·탭 위치 어긋남 수정 (`a9a00f8`)

- **대상 파일**: `app/discover/layout.tsx`, `tests/ui-theme.test.cjs`
- **기존 문제**:
  - `DiscoverLayout`이 Fragment(`<>...</>`)를 반환해 `/discover/archive`의 루트 `.discovery-home[data-home-feed]`가 `#main`의 직속 자식으로 배치되면서 `app/compact-home.css`의 홈(`/`) 전용 헤더·컨테이너 간격 축소 규칙(`body:has(#main > .discovery-home:is([data-home-feed], [data-home-loading]))`)이 `/discover/archive` 탭에서만 오작동해 상단 메뉴와 탭 위치가 위로 당겨짐.
- **수정 내용**:
  - `app/discover/layout.tsx`: Fragment 대신 `<div className="discover-layout">` 래퍼로 `<DiscoverTabs />`와 `{children}`을 감싸 내부 피드 스타일(`data-home-feed`)은 유지하고 `#main > .discovery-home` 직속 매칭만 차단.
  - `tests/ui-theme.test.cjs`: `DiscoverLayout`이 `div.discover-layout`을 반환하고 `/discover/archive` 로딩 시 `data-home-loading`이 설정되지 않는 회귀 테스트 추가.
- **검증 결과**:
  - `node --test tests/ui-theme.test.cjs tests/compact-home.test.cjs`: **15개 전부 통과**
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: **통과**
  - `npm run lint`: **0 errors**
  - `git diff --check`: **이상 없음**
  - `npm run build`: **성공**

---

## [2026-12-17] 성능 개선 및 안정화 수정 내역 (`dd59c43`, `docs/performance-handoff.md` 1~7번)

- **작성일**: 2026-12-17
- **기준 브랜치 / 커밋**: `main` · `6749e11` (*홈 로딩 최적화 및 테마·인기곡 연대기 개선*)
- **근거 문서**: `docs/performance-handoff.md` (1~7번 성능 개선 항목 + 후속 코드 리뷰 보완)
- **변경 규모**: 수정 파일 30개 (`+804 / -583` lines), 신규 파일 15개 (`docs/performance-handoff.md`, `REVISION_HISTORY.MD`, 컴포넌트 4개, 라이브러리 3개, 테스트 6개)

---

## 1. 항목별 상세 수정 내역 (1~7번)

### 1) 다른 저장소의 장애가 로컬 파일 조회까지 늦추는 문제 해결
- **대상**: `lib/allowed-paths.ts`, `lib/filesystem-probe.ts`
- **기존 문제**: `inspectAllowedMediaPath()` 호출 시 검사할 파일 경로와 무관하게 `resolveRoots(configured)`가 등록된 모든 루트(예: 느리거나 응답 없는 NAS UNC 루트)의 `realpath` 해석을 기다려 로컬 파일·썸네일 응답까지 최대 3초 타임아웃만큼 지연됨.
- **수정 내용**:
  - `inspectAllowedMediaPath()` 진입 시 설정 경로 목록(`configuredMediaRoots()`)만 읽고 전체 `resolveRoots()` 즉시 호출을 제거함.
  - 요청 경로(`full`)가 속하는 `candidateRoots`만 선별해 `fs.promises.realpath(full)`과 `resolveRoots(candidateRoots)`를 병렬 실행하고, 해석된 경로가 후보 루트 내에 있으면 다른 루트를 건드리지 않고 즉시 `{ kind: "available", path }` 반환.
  - 후보 루트 내 심볼릭 링크가 다른 허용 루트를 가리키는 경우에만 `otherRoots`를 지연 해석하며, 허용 루트 외부로 탈출하는 링크는 `{ kind: "unavailable" }`로 계속 차단.
  - 입력 경로가 설정된 별칭(드라이브 문자·심볼릭 링크) 하위에 있을 때만 `getAllResolvedRoots()`(호출당 1회 메모이제이션)로 폴백.

---

### 2) 스트리밍 및 재생 시작 시 파일 접근 축소
- **대상**: `app/api/stream/route.ts`, `lib/media-files.ts`, `lib/media-transcode.ts`, `lib/filesystem-probe.ts`
- **수정 내용**:
  - **`app/api/stream/route.ts`**:
    - `prisma.media.findFirst` 조회 컬럼을 `{ id, title, filePath, thumbnailPath, isHidden }` 5개로 좁혀 불필요한 대용량 컬럼(`memo` 등) 로드를 제거함.
    - `preview`, `720p`, `main` 스트리밍 분기의 동기 호출(`fs.existsSync`, `streamFile()` 기본값 `fs.statSync`)을 모두 제거하고 단일 비동기 `statMediaFile()`(`fs.promises.stat` 기반, 테스트 stub 호환을 위해 `promisify(fs.stat)` 폴백 유지)로 파일 존재·크기·`mtimeMs`를 재사용함.
    - `checkAllowed()`가 반환한 검증 경로(`checked.path`)를 그대로 사용하고, `sub`/`preview`/리사이징 썸네일 읽기도 `readFileAsync()`를 통해 일관된 오류 분류를 적용함.
  - **`lib/media-files.ts`**:
    - `inspectSubtitleFiles()` / `readSubtitleDirEntries()`에 `inspectFileSystem()` 타임아웃 보호를 적용하고, 성공(`kind === "ok"`) 결과만 15초 `subtitleDirCache`에 저장하도록 개선함.
  - **`lib/media-transcode.ts`**:
    - `hasLowQualityAsync()`에 `probeFileSystem()` + 인플라이트 중복 제거(`lowQualityPending`) + 15초 TTL 캐시(`lowQualityCache`, 최대 256개, Windows 대소문자 정규화)를 추가하고, `requestLowQuality()` 완료·삭제 시 해당 캐시를 즉시 갱신·정리함.

---

### 3) 재생 대기열 전체 조회 제거
- **대상**: `lib/play-queue.ts`
- **수정 내용**:
  - 일반 보관함 경로를 2단계 조회로 분할함:
    1. **1단계 (`queryIds`)**: `libraryWhere(f, user)` + `libraryOrderBy(f.sort)`로 정렬된 `{ id: true }` 목록만 조회해 현재 영상 위치(`index`)와 전체 건수(`total`) 파악. (필터 밖 영상인 경우 기존 `EMPTY_FILTER` 폴백 유지)
    2. **2단계 (`detailRows`)**: `sliceQueueWindow(idRows, center)`로 추린 최대 81개 창과 `prevId`/`nextId`를 합친 `neededIds`에 대해서만 `{ ...activeWhere, id: { in: neededIds } }`로 `QUEUE_ROW_SELECT` 조회 후 원래 순서대로 매핑.
  - 재생목록 경로(`PlaylistPanel` 전체 목록 전달)와 `prevMedia`, `nextMedia`, `hasPrevBeyond`, `hasNextBeyond`, `listQuery`, `back` 계약은 기존과 동일하게 유지함.

---

### 4) 모바일 썸네일 우선 로딩·반응형 리사이징 및 대표 이미지 갱신 보장
- **대상**: `components/HomeHero.tsx`, `components/ContinueWatching.tsx`, `components/MediaCard.tsx`, `components/MediaGrid.tsx`, `app/play/[id]/page.tsx`, `components/ResponsiveThumbnail.tsx`, `lib/resize-thumbnail.ts`, `lib/thumbnail-width.ts`, `app/api/quality-cover/route.ts`, `lib/use-quality-cover.ts`, `lib/generate-media-cover.ts`, `next.config.ts`
- **수정 내용**:
  - `components/HomeHero.tsx`: 히어로 대표 이미지에 `fetchPriority="high"`, 반응형 `sizes="(max-width: 768px) 100vw, 560px"` 적용.
  - `components/MediaCard.tsx`, `components/MediaGrid.tsx`: `MediaCard`에 `priority?: boolean` prop을 추가하고, `MediaGrid` 첫 카드(`index === 0`)에만 `priority`를 전달해 `fetchPriority="high"`를 상단 핵심 카드에 집중(`eager < 4` 유지).
  - `components/ContinueWatching.tsx`, `app/play/[id]/page.tsx` (`UpNextCard`): `sizes` 및 `decoding="async"` 적용.
  - **모바일·화면별 실제 리사이징 썸네일 도입 (`ResponsiveThumbnail`)**: `<Image unoptimized>`에서 적용되지 않던 반응형 크기 선택을 위해 허용 폭(`THUMBNAIL_WIDTHS`: 96~1280) 기반 `srcSet`/`<picture>` 및 서버 측 `sharp` WebP 리사이징(`lib/resize-thumbnail.ts`, `app/api/stream/route.ts`, `app/api/quality-cover/route.ts`)을 도입함. Windows standalone 빌드에서 `sharp`/`libvips` DLL이 포함되도록 `next.config.ts`의 `outputFileTracingIncludes`도 보강함.
  - **대표 이미지 신선도 유지 (`lib/generate-media-cover.ts`)**: 초기 30초 `stat` TTL 캐시는 같은 경로·같은 크기 파일 교체 시 구 이미지가 남을 수 있어 제거하고, 진행 중인 동일 경로 `stat` 요청 공유(`sourceChecks`) + `probeFileSystem()` 타임아웃 보호만 유지해 순차 요청마다 최신 파일을 확인하도록 함.

---

### 5) 다운로드 현황 폴링 및 NAS 백그라운드 백업 확인 경량화
- **대상**: `app/api/downloads/route.ts`, `lib/use-downloads.ts`, `components/Nav.tsx`, `components/WorkCenter.tsx`, `lib/media-backup-coverage.ts`
- **수정 내용**:
  - `GET /api/downloads?summary=1`: 완료 작업 50건 조회와 NAS 저장소 프로브를 건너뛰고 `{ active, paused, storageProblem, summary: true }`만 반환하며, `&storage=1`일 때만 저장소 상태를 포함함.
  - `lib/use-downloads.ts`: `summary`/`full` 모드 분리 및 유휴 백오프(**15초 → 30초 → 60초**) 적용, 활성 작업 감지·`refreshDownloads()`·탭 복귀 시 0단계 초기화.
  - `lib/media-backup-coverage.ts`: `verifyBackupCopy()`에 동시 `fs.lstat` 합치기(`pendingBackupChecks`)와 `probeFileSystem()`을 적용해 실시간 삭제/손상 감지는 유지함.

---

### 6) 대량 등록·편집 후 첫 검색의 색인 비용 분산
- **대상**: `lib/library-search.ts`, `lib/local-import.ts`, `app/api/media/bulk/route.ts`, `lib/media-db.ts`, `instrumentation.ts`
- **수정 내용**:
  - `lib/library-search.ts`: `processDirtyBatch()`와 `runSerializedBatch()`로 색인 배치를 분리·직렬화해 백그라운드 워밍업과 즉시 검색 간 SQLite 쓰기 잠금 경쟁을 차단함.
  - `scheduleLibrarySearchWarmup({ batchSize = 40, delayMs = 120, yieldMs = 40 })` 및 `stopLibrarySearchWarmup()` 추가(`.unref()` 타이머 사용). 사용자가 즉시 검색(`refreshLibrarySearch()`)을 실행하면 진행 중인 배치를 기다린 뒤 남은 변경분을 모두 처리함.
  - `lib/local-import.ts`, `app/api/media/bulk/route.ts`, `lib/media-db.ts`, `instrumentation.ts`에 워밍업 호출을 연결함.

---

### 7) 홈 초기 JavaScript·CSS 경량화 (상단 도구 패널 코드 분할)
- **대상**: `components/CommandPalette.tsx` + `CommandPaletteDialog.tsx`, `components/WorkCenter.tsx` + `WorkCenterDialog.tsx`, `components/ThemeQuickSwitch.tsx` + `ThemeQuickSwitchPopover.tsx`
- **수정 내용**:
  - 초기 번들에는 각 트리거 버튼·전역 단축키(`Ctrl/Cmd+K`, `/`)·`summary` 배지만 남기고, 모달/팝오버 본문(`PAGES`, `InstantQueuePanel`, `ThemeQuickSwitchPopover` 등)은 `next/dynamic(..., { ssr: false })`로 분리해 열릴 때만 로드함.

---

## 2. 후속 코드 검토 및 안정화 보완 내역

1. **① 저장 경로 순환 참조 제거 (`lib/filesystem-probe.ts`, `lib/media-files.ts`, `lib/media-storage.ts`)**
   - `media-files.ts`가 `media-storage.ts`를 import하면서 `media-files → media-storage → prisma → media-files` 순환 참조가 발생해 일부 테스트/초기화 경로에서 `PUBLIC_MEDIA_DIR`이 기본 경로(`D:\MediaArchiveData\media`)로 고정되던 문제를 해결함. `PROBE_TIMEOUT_MS`, `withTimeout`, `probeFileSystem`, `inspectFileSystem`, `checkMissingShare`를 Prisma 비의존 독립 모듈 `lib/filesystem-probe.ts`로 분리함.
2. **② NAS 일시 장애(503)와 실제 파일 없음(404) 구분 (`lib/allowed-paths.ts`, `lib/media-files.ts`, `app/api/stream/route.ts`)**
   - `inspectFileSystem()`으로 `ENOENT`/`ENOTDIR`와 일시 오류·타임아웃(`unavailable`, `temporary: true`)을 분리하고, `checkMissingShare()`로 Windows SMB가 끊김을 `ENOENT`로 보고하는 경우까지 `503 Service Unavailable (Cache-Control: no-store)`로 반환하도록 보완함. 권한 오류·외부 링크 탈출·실제 누락은 계속 `404`를 반환함.
3. **③ 요약 요청 중 상세 조회 누락 방지 (`lib/use-downloads.ts`)**
   - `inflightFull`, `upgradeToFull` 플래그와 `fullState`(`loaded: false` 유지)를 분리해 `?summary=1` 요청이 진행 중인 상태에서 작업 센터를 열거나 `refreshDownloads()`를 호출해도 요약 응답 직후 자동으로 전체 `/api/downloads` 조회가 이어지도록 수정함.
4. **④ 유휴 시 NAS 저장소 경고 고착 해소 (`app/api/downloads/route.ts`, `lib/use-downloads.ts`)**
   - `useDownloads` 요약 폴링 시 최초 1회 이후 주기적으로(`SUMMARY_STORAGE_POLL_MS = 30_000`) `?summary=1&storage=1`을 요청하고 `downloads/route.ts`에서 저장소 상태만 선택적으로 반환해 유휴 상태에서도 NAS 연결 복구 여부가 갱신되도록 함.
5. **⑤ 대표 이미지 동일 경로·크기 교체 대응 (`lib/generate-media-cover.ts`, `tests/quality-cover.test.cjs`)**
   - 30초 `stat` TTL 캐시를 제거해 파일 교체 시 구 이미지가 남지 않게 수정하고 회귀 테스트를 보강함.
6. **⑥ 모바일 반응형 WebP 썸네일 및 테스트 보강 (`tests/portable.test.cjs`, `tests/subtitle-review.test.cjs`)**
   - `ResponsiveThumbnail` + `resize-thumbnail.ts` + `sharp` Windows standalone 추적을 추가하고, `portable.test.cjs`(sharp/WebP 번들 검증) 및 `subtitle-review.test.cjs`(fetch mock 정리)도 함께 안정화함.

---

## 3. 변경·신규 파일 전체 목록

### 수정 파일 (30개)
| 파일 | 주요 변경 |
|---|---|
| `app/api/downloads/route.ts` | `?summary=1` 및 `&storage=1` 선택적 저장소 상태 조회 |
| `app/api/media/bulk/route.ts` | 일괄 태그/인물 변경 후 `scheduleLibrarySearchWarmup()` 호출 |
| `app/api/quality-cover/route.ts` | `width` 기반 WebP 리사이징 및 ETag 조건부 응답 |
| `app/api/stream/route.ts` | 좁은 `select`, 비동기 `stat`/읽기, NAS 503 분리, 썸네일 리사이징 |
| `app/play/[id]/page.tsx` | `UpNextCard` `sizes="160px"`, `decoding="async"` |
| `components/CommandPalette.tsx` | 버튼·단축키 경량 래퍼 + `CommandPaletteDialog` 동적 로드 |
| `components/ContinueWatching.tsx` | `ResponsiveThumbnail` 적용 |
| `components/HomeHero.tsx` | `ResponsiveThumbnail`, `fetchPriority="high"`, `sizes` 적용 |
| `components/MediaCard.tsx` | `ResponsiveThumbnail`(`densityVariants`), `priority` prop 적용 |
| `components/MediaGrid.tsx` | 첫 번째 카드(`index === 0`)에만 `priority` 전달 |
| `components/Nav.tsx` | 상단 배지용 `useDownloads(..., "summary")` 적용 |
| `components/ThemeQuickSwitch.tsx` | 트리거 경량 래퍼 + `ThemeQuickSwitchPopover` 동적 로드 |
| `components/WorkCenter.tsx` | `summary` 배지 경량 래퍼 + `WorkCenterDialog` 동적 로드 |
| `instrumentation.ts` | 서버 시작 2초 후 미처리 색인 워밍업 예약 |
| `lib/allowed-paths.ts` | 후보 루트 우선 확인, `temporary: true`·SMB 끊김 구분 |
| `lib/generate-media-cover.ts` | 진행 중 `stat` 공유 + 타임아웃 제한 (순차 재검증 보장) |
| `lib/library-search.ts` | 소량 배치 백그라운드 워밍업 + `activeBatch` 직렬화 |
| `lib/local-import.ts` | 로컬 가져오기 후 `scheduleLibrarySearchWarmup()` 호출 |
| `lib/media-backup-coverage.ts` | `verifyBackupCopy()` 동시 `fs.lstat` 합치기 |
| `lib/media-db.ts` | `createMediaWithRelations()` 후 `scheduleLibrarySearchWarmup()` 호출 |
| `lib/media-files.ts` | `filesystem-probe.ts` 분리 적용, `inspectSubtitleFiles()` 추가 |
| `lib/media-storage.ts` | `probeFileSystem` re-export (`lib/filesystem-probe.ts`) |
| `lib/media-transcode.ts` | `hasLowQualityAsync` 15초 캐시·타임아웃 보호·완료 후 갱신 |
| `lib/play-queue.ts` | 일반 보관함 대기열 ID 조회 후 창(최대 81개)만 상세 조회 |
| `lib/use-downloads.ts` | `summary`/`full` 상태 분리, 업그레이드 큐잉, 유휴 백오프, 주기적 저장소 확인 |
| `lib/use-quality-cover.ts` | `densityVariants` 배율 variant에 맞춘 화질 개선 판단 |
| `next.config.ts` | Windows `@img/sharp-win32-x64/lib/**/*` standalone 트레이싱 추가 |
| `tests/portable.test.cjs` | standalone 패키지 내 Windows `sharp`/libvips 동작 검증 추가 |
| `tests/quality-cover.test.cjs` | 동일 경로·크기 교체 재검증 및 타임아웃 중복 억제 테스트 추가 |
| `tests/subtitle-review.test.cjs` | `GEMINI_API_KEY`·`global.fetch` mock 테스트 격리 보강 |

### 신규 파일 (15개)
| 파일 | 역할 |
|---|---|
| `lib/filesystem-probe.ts` | Prisma 비의존 파일시스템 타임아웃·SMB/일시 장애 판별 유틸 |
| `lib/resize-thumbnail.ts` | `sharp` 기반 WebP 썸네일 리사이징 유틸 |
| `lib/thumbnail-width.ts` | 허용 썸네일 폭/DPR 파싱 및 URL 생성 헬퍼 |
| `components/ResponsiveThumbnail.tsx` | 동일 출처 반응형 `srcSet`/`<picture>` 썸네일 컴포넌트 |
| `components/CommandPaletteDialog.tsx` | 빠른 검색 다이얼로그 지연 로드 컴포넌트 |
| `components/WorkCenterDialog.tsx` | 작업 센터 다이얼로그 지연 로드 컴포넌트 |
| `components/ThemeQuickSwitchPopover.tsx` | 테마·컬러·효과음 팝오버 지연 로드 컴포넌트 |
| `docs/performance-handoff.md` | 성능 개선 인수인계 기준 문서 |
| `tests/performance-optimizations.test.cjs` | 경로 격리, 스트리밍, 대기열 2단계, 커버 재검사, 다운로드 백오프 검증 |
| `tests/library-search-warmup.test.cjs` | 소량 분할 색인, 초성/별칭, 동시 검색 경합, 트리거, 재시작 재개 검증 |
| `tests/nav-code-split.test.cjs` | 3개 상단 도구 초기 미마운트·단축키/클릭 동적 열림 검증 |
| `tests/downloads-polling.test.cjs` | 요약 중 상세 승격, HTTP 오류 복구, 유휴 저장소 경고 복구, 요약 API 경량화 검증 |
| `tests/responsive-thumbnail.test.cjs` | 반응형 마크업, 화질 판단, 스트리밍 리사이징, 304 조건부 응답 검증 |
| `tests/stream-storage-outage.test.cjs` | `realpath`/`stat`/`readFile` 타임아웃 및 SMB 끊김 503 vs 누락·권한 오류 404 검증 |
| `REVISION_HISTORY.MD` | 본 수정 내역 문서 |

---

## 4. 검증 결과 및 참고 사항

### 확인 완료된 검증
- **후속 안정화·핵심 회귀 테스트 (10개 파일 · 49/49 통과)**:
  - `tests/downloads-polling.test.cjs`, `tests/responsive-thumbnail.test.cjs`, `tests/stream-storage-outage.test.cjs`
  - `tests/performance-optimizations.test.cjs`, `tests/library-search-warmup.test.cjs`, `tests/nav-code-split.test.cjs`
  - `tests/quality-cover.test.cjs`, `tests/home-api-stagger.test.cjs`, `tests/media-storage.test.cjs`, `tests/stream.test.cjs`
- **패키지·저장 경로 테스트 (2개 파일 · 3/3 통과)**:
  - `tests/local-library.test.cjs`, `tests/local-package-update.test.cjs`
- **정적 검증**:
  - `node node_modules/typescript/bin/tsc --noEmit --incremental false`: 통과 (오류 0)
  - `npm run lint`: 통과 (오류 0건, 기존 `.cjs` 파일 경고 10건만 유지)
  - `npm run build` / `git diff --check`: 커밋 직전 최종 검증 실행

### 미실측·참고 사항
- **리사이징 썸네일 캐시 정책**: `app/api/stream/route.ts`에서 `width` 파라미터가 포함된 썸네일은 현재 `Cache-Control: private, no-cache`로 응답하므로 브라우저 재방문 시 `304` 재검증 요청이 발생함(추후 필요 시 짧은 `max-age` 또는 서버 측 리사이즈 캐시 검토 가능).
- **실환경 미측정**: 실제 NAS 네트워크 지연 및 휴대폰 실기기 통신망에서의 FCP·LCP·전송 바이트 비교 실측은 아직 수행하지 않음.
- **기존 패키징 테스트 참고**: 앞선 검토 리포트 기준, 11월 10일 생성된 구 배포 패키지 대상 테스트 1건은 이번 변경과 무관한 기존 패키지 문구 차이로 보고됨.
