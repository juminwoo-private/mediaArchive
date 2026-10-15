# MediaServer 포터블 패키지 — 트러블슈팅 정리

작성일: 2026-06-05

---

## 문제 1. Error code 14: Unable to open the database file

### 증상
```
Error querying the database: Error code 14: Unable to open the database file
```
서버 시작 후 모든 API 요청에서 발생. 페이지가 아예 동작하지 않음.

### 원인
`server.bat`에서 `DATABASE_URL`을 `file:///D:/MediaServer/prisma/dev.db` 형식으로 설정했는데,
Prisma의 SQLite 쿼리 엔진이 `file:///`을 파싱할 때 경로를 `/D:/MediaServer/...`로 해석함.
Windows에서 `/D:/...`는 유효하지 않은 경로 → SQLite가 파일을 열지 못함 (SQLITE_CANTOPEN).

| 형식 | 결과 |
|------|------|
| `file:///D:/path/dev.db` | ❌ 경로가 `/D:/path`로 파싱됨 |
| `file:D:/path/dev.db` | ✅ 정상 동작 |
| `file:./prisma/dev.db` | ✅ 정상 동작 (CWD 기준 상대경로) |

### 해결
`server.bat`에서 백슬래시를 슬래시로 치환한 뒤 `file:` 직접 사용:

```bat
setlocal enabledelayedexpansion
set "D=%~dp0"
set "DF=!D:\=/!"
set "DATABASE_URL=file:!DF!prisma/dev.db"
```

`%~dp0` = `D:\MediaServer\` → `DF` = `D:/MediaServer/` → `DATABASE_URL` = `file:D:/MediaServer/prisma/dev.db`

### 추가 조치
패키지의 `.env` 파일에서 `DATABASE_URL` 제거.
Prisma 네이티브 엔진이 `.env`를 직접 읽을 경우 상대경로(`file:./prisma/dev.db`)와 충돌 가능.
`server.bat`이 절대경로로 설정하므로 `.env`에는 불필요.

---

## 문제 2. Failed to fetch metadata (yt-dlp 실행 실패)

### 증상
```
Failed to fetch metadata. Check the URL and ensure yt-dlp is installed.
```
또는:
```
Error: Command failed: "D:\MediaServer\yt-dlp.exe" --dump-json "..."
code: 1, stdout: '', stderr: ''
```
yt-dlp.exe가 존재함에도 stderr 없이 코드 1로 즉시 종료.

### 원인
패키징 스크립트가 pip으로 설치된 yt-dlp를 복사했기 때문.

```
C:\Users\...\Python312\Scripts\yt-dlp.exe  ← pip 버전 (Python 런타임 래퍼)
```

pip 설치 버전의 `.exe`는 Python 런처일 뿐이며, 실행 시 Python 런타임을 내부에서 호출함.
대상 PC에 Python이 설치되어 있지 않으면 오류 메시지 없이 바로 종료됨.

GitHub에서 공식 배포하는 독립 실행형 EXE는 Python 불필요 (자체 포함 바이너리).

### 해결

**`scripts/make-package.ps1` 수정:**
- 프로젝트 루트의 `yt-dlp.exe`(독립 실행형)를 우선 사용
- 없으면 GitHub에서 자동 다운로드
- pip 버전은 최후 수단으로만 사용 (경고 표시)

**`lib/downloader.ts` 수정 — `findYtDlp()` 함수 추가:**
```typescript
function findYtDlp(): string {
  const bundled = path.join(process.cwd(), "yt-dlp.exe");
  if (fs.existsSync(bundled)) return bundled;
  return "yt-dlp"; // PATH fallback
}
```
PATH에만 의존하지 않고 서버 루트의 번들된 파일을 직접 참조.
`getMetadata`, `downloadMedia`, 썸네일 재시도 세 곳 모두 적용.

**독립 실행형 다운로드:**
```
https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
```

---

## 문제 3. Foreign key constraint violated on media.create()

### 증상
```
Invalid `prisma.media.create()` invocation:
Foreign key constraint violated: `foreign key`
```
로그인 후 동영상 저장 시 발생. 다운로드는 성공했지만 DB 저장 실패.

### 원인

**원인 A — 세션 쿠키의 `userId`가 DB에 없는 사용자를 참조**

`media.create()`의 `userId` 필드는 세션 JWT에서 가져오는데,
패키지를 재압축 해제하면 `prisma/dev.db`가 초기화되지만 브라우저 쿠키의 이전 `userId`는 그대로 남음.
→ DB에 없는 UUID를 FK로 참조 → 외래키 제약 위반.

**원인 B — 세션 쿠키의 `secure: true` 설정**

```typescript
// lib/session.ts (수정 전)
cookieStore.set("session", session, {
  secure: true,  // HTTP 환경에서 쿠키 전송 차단
  ...
});
```

이 서버는 HTTP로 동작하는 로컬 서버인데 `secure: true`는 HTTPS에서만 쿠키를 전송.
localhost는 브라우저 예외로 동작하지만, LAN IP(`192.168.x.x`)로 접근 시 세션이 정상 동작하지 않을 수 있음.

### 해결

**`lib/session.ts` — `secure: false`로 변경:**
```typescript
cookieStore.set("session", session, {
  secure: false,  // HTTP 로컬 서버용
  httpOnly: true, // JS 접근 차단은 유지
  sameSite: "lax",
  ...
});
```

**`app/api/media/route.ts` — userId 방어적 검증 추가:**
```typescript
const session = await getSession();
let userId: string | null = session?.id || null;
if (userId) {
  const userExists = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true }
  });
  if (!userExists) userId = null; // DB에 없으면 null 처리
}
```
세션 JWT가 유효하더라도 해당 사용자가 DB에 실제로 존재하는지 확인.
존재하지 않으면 FK 에러 대신 `userId = null`로 저장.

---

## 공통 사항 — 패키지 크기 폭증 방지

### 증상
ZIP 크기가 196 MB → 393 MB로 두 배 증가.

### 원인
Next.js의 NFT(Node File Tracing)가 standalone 빌드 시 `process.cwd()` 하위를 추적하는데,
이전 패키징 결과물인 `dist/MediaServer/`(약 287 MB)가 프로젝트 루트 안에 있어서
다음 빌드 시 standalone에 함께 포함됨.

### 해결
`make-package.ps1`에 두 단계 추가:
1. **빌드 전 정리 (Step 0):** `dist/MediaServer/` 삭제 후 빌드
2. **빌드 후 정리 (Step 3):** standalone 내 잘못 추적된 `dist/` 폴더 제거

---

## 현재 PC용 패키지를 다시 만들 때

`npm run package:local`은 처음 실행하면 개발판의 라이브러리 복사본을 만듭니다.
`dist/MediaServer-Local`이 이미 있으면 해당 배포판의 데이터를 기준으로 코드를 업데이트합니다.
개발판 DB로 되돌리거나 배포판 DB를 초기화하지 않습니다.

빌드는 별도 임시 폴더에서 준비합니다. 빌드가 실패하면 기존 배포판과 서버는 그대로 유지됩니다.
교체 직전 `dist/MediaServer-Local-backup-날짜-식별자`에 이전 코드·DB·실행 설정을 백업합니다.
DB, 영상 파일, 로그인 키, `.env`, 실행 배치 파일은 기존 위치에 유지하고,
서버가 실행 중이었다면 해당 배포판 서버만 잠시 종료한 뒤 다시 실행합니다.
복사 또는 서버 실행이 실패하면 이전 코드를 복구합니다.
대기 중이거나 진행 중인 다운로드가 있으면 먼저 완료 또는 취소해야 업데이트할 수 있습니다.

생성되는 `dist/MediaServer-Local.zip`에는 업데이트 시점의 배포판 DB 복사본이 포함됩니다.
영상 파일은 이 PC의 기존 경로에서 읽습니다. 인물 프로필 사진은 ZIP에 포함됩니다.
이전 ZIP도 백업 폴더에 보관합니다. ZIP 생성 실패 시 기존 ZIP은 유지됩니다.
ZIP은 이 PC용 복사본이며, ZIP을 따로 풀어 쓴 DB는 자동 동기화되지 않습니다.

### 개발판과 배포판이 같은 DB 쓰기 (2026-10-14부터)

예전에는 개발판(`npm run dev`, `prisma/dev.db`)과 배포판(`dist/MediaServer-Local/prisma/dev.db`)이 서로 다른 DB를 써서,
한쪽에서 넣은 영상·착장이 다른 쪽에 안 보이고 로그인도 따로였습니다(로그인 키가 달라 다른 쪽을 열면 로그아웃된 것처럼 보임).
지금은 개발판 `.env`가 배포판 DB와 로그인 키를 가리킵니다.

- `DATABASE_URL="file:D:/MyProject/dist/MediaServer-Local/prisma/dev.db"`, `JWT_SECRET` = 배포판 `secret.key` 값
- 배포판 `public/media`는 개발판 `public/media`를 가리키는 정션(연결 폴더)이라, 썸네일·인물 사진도 같은 폴더를 씁니다.
  `package:local` 업데이트는 `public/media`를 교체하지 않아 정션이 유지됩니다.
- 두 서버는 모두 7777 포트라 동시에 켤 수 없습니다(같은 DB에 동시에 쓰지 않도록 한쪽만 켭니다).
- ⚠️ 이제 실제 데이터는 배포판 폴더 안에 있습니다. `dist/MediaServer-Local` 폴더를 지우면 데이터도 지워집니다.
  코드 반영은 폴더를 지우지 말고 `npm run package:local`로 하세요. 폴더를 새로 만들어야 하면 먼저 `prisma/dev.db`처럼 DB를 백업하고,
  새로 만든 뒤에는 `secret.key`가 바뀌므로 개발판 `.env`의 `JWT_SECRET`도 맞춰야 합니다.
- 예전 개발판 DB(`prisma/dev.db`)는 더 쓰지 않습니다. 통합 전 백업: `prisma/backup/dev.db.before-unify-20261014-143304.bak`, `prisma/backup/dist.db.before-unify-20261014-143304.bak`,
  옛 배포판 폴더 `dist/MediaServer-Local-before-unify-20261014-143304`.

## 문제 5. yt-dlp failed (exit 1) and produced no output files

작성일: 2026-09-13

### 증상
다운로드 저장 버튼 클릭 시 다운로드가 진행되다가(퍼센트가 올라가다가) 중간에 실패:
```
yt-dlp failed (exit 1) and produced no output files
```
메타데이터 조회(`getMetadata`)는 정상 동작 — 실패는 실제 스트림 다운로드 단계에서만 발생.

### 원인
번들된 `yt-dlp.exe`(프로젝트 루트 및 `dist/MediaServer/`)가 2026.03.17 버전으로 고정되어
90일 이상 업데이트되지 않음. 유튜브 쪽 서명/스트리밍 URL 방식이 그 사이 바뀌면서
특정 포맷(예: `401`, 고비트레이트 AV1)의 실제 청크 다운로드 도중
```
ERROR: unable to download video data: HTTP Error 403: Forbidden
```
로 중단됨. `downloadMedia()`는 이 비정상 종료(exit 1)와 산출물 없음을 감지해 위 에러를 던짐 — 즉,
`lib/downloader.ts` 자체의 로직 문제가 아니라 **바이너리 노후화**가 근본 원인.

재현: `yt-dlp.exe --version` → `2026.03.17` (90일 경고 표시), 실제 다운로드 시 진행률 20~90% 사이
아무 지점에서나 403으로 중단. `yt-dlp.exe -U`로 2026.08.19로 업데이트 후 동일 URL 재시도 →
정상적으로 병합까지 완료.

### 해결
`yt-dlp.exe -U`로 최신 버전으로 교체 (프로젝트 루트 **및** `dist/MediaServer/` 양쪽 모두 —
`make-package.ps1`이 패키징 시점에 프로젝트 루트의 로컬 사본을 그대로 복사하므로, 루트가 오래되면
새로 패키징해도 오래된 바이너리가 그대로 들어감).

### 예방
yt-dlp는 유튜브 쪽 변경에 맞춰 자주 릴리즈되므로, 다운로드가 이유 없이 실패하기 시작하면
가장 먼저 `yt-dlp.exe --version` / `-U`부터 확인. 90일 경고가 뜬 상태로 방치하지 않는다.
필요하면 서버 시작 스크립트나 관리자 페이지에 버전 체크를 추가해 조기에 알아채는 것도 고려.

---

## 요약

| # | 증상 | 원인 | 수정 파일 |
|---|------|------|-----------|
| 1 | Error code 14 (DB 열기 실패) | `file:///` 형식이 Windows에서 `/D:/...`로 파싱됨 | `server.bat`, `.env` |
| 2 | yt-dlp 실행 실패 (코드 1, 출력 없음) | pip 버전 yt-dlp가 Python 런처라 Python 없이 실행 불가 | `make-package.ps1`, `lib/downloader.ts` |
| 3 | FK constraint violated | 세션 userId가 초기화된 DB에 없는 사용자 참조 | `lib/session.ts`, `app/api/media/route.ts` |
| 4 | ZIP 크기 폭증 | NFT가 이전 패키지 폴더를 standalone에 포함 | `make-package.ps1` |
| 5 | yt-dlp exit 1, 산출물 없음 (다운로드 도중 403) | 번들 yt-dlp.exe가 90일+ 노후화되어 유튜브 최신 스트리밍 방식과 불일치 | `yt-dlp.exe` (루트 + `dist/MediaServer/`) |
