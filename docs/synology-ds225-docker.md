# Synology DS225+ (RAM 10GB) Docker 설치·운영 가이드

DS225+는 **Intel Celeron J4125 (x86_64)** + **Container Manager**를 지원합니다. 기본 메모리는 2GB이고, 이 문서는 8GB를 더해 **10GB**로 늘린 상태를 기준으로 합니다.  
**빌드는 NAS 밖(GitHub Actions 또는 PC)**에서 하고, **DS225+에서는 경량 운영 이미지만 실행**하도록 구성했습니다.

- 컨테이너 메모리 상한: `4GB` (`NODE_OPTIONS=--max-old-space-size=2048`)
- 영상 폴더: `/volume1/mediaArchive` → 컨테이너 `/nas` 직접 마운트 (SMB 끊김 없음)
- 포함 도구: Node.js 22, Prisma(SQLite), `sharp`, `ffmpeg`, 최신 `yt-dlp`

---

## 1단계: DSM에 Container Manager 설치 및 폴더 준비

1. DSM **패키지 센터**에서 **Container Manager** 설치
2. **File Station**에서 아래 폴더 생성:
   - `/volume1/docker/media-archive`
   - `/volume1/docker/media-archive/data`
   - `/volume1/docker/media-archive/data/media`
3. 기존 PC 데이터를 유지하려면 아래 파일/폴더를 NAS로 복사:
   - PC `D:\MediaArchiveData\library.db` → NAS `/volume1/docker/media-archive/data/library.db`
   - PC `D:\MediaArchiveData\media\persons` → NAS `/volume1/docker/media-archive/data/media/persons` (인물 사진 유지)
   - *(선택)* PC `D:\MediaArchiveData\jwt-secret.key` → NAS `/volume1/docker/media-archive/data/jwt-secret.key`

---

## 2단계: Docker 이미지 준비 (A 또는 B 중 선택)

### 방법 A (추천 · PC에 Docker 설치 불필요): GitHub Actions로 자동 빌드 후 Pull

1. 이 저장소를 GitHub(`main` 브랜치)에 푸시하면 `.github/workflows/docker-nas.yml`이 자동으로 `linux/amd64` 이미지를 빌드해 **GHCR**에 올립니다.
   - 이미지 주소: `ghcr.io/juminwoo-private/mediaarchive:latest`
2. 저장소가 비공개(Private)라면 아래 둘 중 하나를 진행합니다:
   - **간편**: GitHub → Packages → `mediaarchive` → Package settings에서 가시성 확인, 또는
   - **비공개 유지**: GitHub → Settings → Developer settings → Personal access tokens (classic)에서 **`read:packages`** 권한 토큰 발급 → DSM **Container Manager → 레지스트리 → 설정 → 추가**에서 `ghcr.io` 등록(사용자명: GitHub 아이디, 비밀번호: 발급한 토큰).

### 방법 B (PC에 Docker Desktop이 있는 경우): `.tar` 파일로 수동 가져오기

1. Windows PC PowerShell에서 실행:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\build-nas-docker.ps1
   ```
2. 생성된 `dist\media-archive-ds225.tar` 파일을 NAS로 복사
3. DSM **Container Manager → 이미지 → 작업 → 가져오기 → 파일에서 추가**로 `.tar` 파일 불러오기

---

## 3단계: Container Manager 프로젝트 실행

1. DSM **Container Manager → 프로젝트 → 생성**
2. 프로젝트 이름: `media-archive`
3. 경로: `/volume1/docker/media-archive`
4. 소스: **`docker-compose.yml` 만들기** 선택 후 이 저장소의 `docker-compose.yml` 내용을 그대로 붙여넣기
   - *(필요한 키만 주석을 해제해 값 입력. PC에서 쓰던 값은 PC의 `.env`에 있음)*
     - 인물 사진 웹 검색·착장 찾기: `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`
     - 유튜브 검색: `YOUTUBE_API_KEY`
     - AI 요약: `GEMINI_API_KEY`와 `GEMINI_FREE_DAILY_LIMIT`(없으면 동작하지 않음), 모델을 바꿀 때만 `GEMINI_SUMMARY_MODEL`
     - 값에 `$`가 있으면 `$$`로 적음
   - *(공유 폴더 위치가 `/volume1/mediaArchive`가 아니라면 `volumes` 줄의 왼쪽 경로만 실제 경로로 수정)*
5. **다음 → 완료** 클릭 후 컨테이너가 `running (healthy)` 상태가 될 때까지 20~30초 대기
6. 브라우저에서 `http://192.168.133.102:7788` 접속 확인

---

## 4단계: 최초 1회 경로 재연결 (기존 PC DB를 옮긴 경우)

PC에서 옮긴 DB에는 영상 경로가 `\\192.168.133.102\mediaArchive\...`로 저장되어 있습니다.

1. 관리자 계정으로 로그인 후 **`/settings` (설정)** 이동
2. **다운로드 저장 위치**를 `/nas`로 변경 후 저장
3. **옮긴 영상 다시 연결**에서 이전 경로(`\\192.168.133.102\mediaArchive`)가 자동 표시되면 **새 위치에서 확인 → 연결** 실행
   - 기존 재생목록·시청기록·인물·태그가 모두 유지된 채 NAS 로컬 경로(`/nas/...`)로 한 번에 전환됩니다.

---

## 5단계: 외부(모바일) 접속 & 업데이트

- **모바일 외부 접속**: DSM **패키지 센터**에서 **Tailscale**을 설치·로그인하면 PC가 꺼져 있어도 `http://<NAS-Tailscale-IP>:7788`로 언제든 접속할 수 있습니다.
- **코드 업데이트 (자동)**:
  - `docker-compose.yml`에 포함된 **Watchtower**가 5분마다 `ghcr.io`의 새 이미지를 확인해 `media-archive`만 자동으로 교체 재시작하고 구 이미지를 삭제합니다.
  - PC에서 `git push origin main`만 실행하면 GitHub Actions 빌드 완료 후 수 분 내로 NAS에 자동 반영됩니다.
  - 기존 `/volume1/docker/media-archive/data`와 `/volume1/mediaArchive` 볼륨은 유지되므로 데이터가 지워지지 않습니다.

---

## 메모리·키 설정 바꾸기

저장소의 `docker-compose.yml`은 NAS에 자동으로 반영되지 않습니다. 바뀌면 NAS에서 직접 고칩니다.

1. **Container Manager → 프로젝트 → `media-archive`** 를 **중지**하고 **YAML 구성**을 엽니다.
2. 필요한 줄만 고칩니다(NAS에서 따로 바꾼 값이 있을 수 있어 통째로 붙여넣지 않습니다).
3. 저장한 뒤 **빌드**합니다. 다시 시작만 하면 바뀐 값이 적용되지 않습니다.

| 항목 | RAM 10GB | RAM 2GB (증설 전) |
|---|---|---|
| `mem_limit` | `4g` | `900m` |
| `memswap_limit` | `4g` | `1536m` |
| `NODE_OPTIONS`의 `max-old-space-size` | `2048` | `512` |

- `memswap_limit`이 `mem_limit`보다 작으면 컨테이너가 시작되지 않으므로 두 값을 함께 바꿉니다.
- `FFMPEG_THREADS`는 메모리가 아니라 CPU 설정이라 메모리를 늘려도 `2`로 둡니다.
- CPU는 그대로이므로 4K 영상 여러 개를 동시에 `720p 변환`할 때는 동시 작업 수를 줄여 쓰는 것이 안정적입니다.
