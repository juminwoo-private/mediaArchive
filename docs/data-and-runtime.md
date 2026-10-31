# 데이터 위치와 서버 실행

코드와 실제 데이터를 분리한다. 현재 PC의 코드는 `D:\mediaArchive`, DB·사진·백업·Whisper는 `D:\MediaArchiveData`에 있다. 영상 원본 저장 설정 `D:\Videos\Archive`는 유지한다.

`.env`의 `MEDIA_ARCHIVE_DATA_DIR`, `MEDIA_ARCHIVE_MEDIA_DIR`, `DATABASE_URL`, `WHISPER_DIR`로 위치를 지정한다. 로그인 서명키와 API 키는 `.env`에만 두고 Git에는 올리지 않는다. 현재 연결은 관리자 설정 화면의 **서버·작업 상태**에서 확인한다.

## 실행

`npm run dev`를 실행한다. 같은 포트가 점유돼 있으면 현재 접속 주소를 안내한다. 다른 포트라도 같은 DB를 쓰는 서버가 살아 있으면 시작을 거부한다. 서버를 종료한 뒤 다시 실행할 수 있고, 비정상 종료한 서버의 DB 소유권은 다음 실행에서 인계한다.

Windows에서 만료된 잠금의 프로세스 번호가 다른 프로그램에 재사용되었는지 시작 시각으로 확인한다. 새 프로세스가 잠금 만료 후 생성된 경우에는 이전 서버로 취급하지 않는다. 실행 중인 기존 서버나 확인할 수 없는 프로세스의 잠금은 유지한다.

`npm run dev`는 첫 페이지 컴파일이 빠른 Turbopack으로 실행한다. `instrumentation.ts`의 Node 전용 초기화 코드를 명시적인 `NEXT_RUNTIME === "nodejs"` 분기 안에 두어 Edge 빌드의 Node 모듈 오류를 방지한다. Turbopack이 오류 코드 표시 중 `not a char boundary`로 비정상 종료하면 기존 개발 서버를 종료한 뒤 `npm run dev:webpack`으로 우회 실행할 수 있다. Webpack은 처음 여는 페이지의 컴파일이 더 느릴 수 있다. 캐시 삭제 경고는 다시 컴파일하느라 느려질 수 있다는 뜻이며 라이브러리 DB나 영상이 삭제되었다는 의미가 아니다. `npm run build`와 `npm run start`의 배포 실행 방식은 유지한다.

원래 `D:\MyProject` DB와 미디어는 이전 전 사본으로 보존돼 있다. 옛 서버를 실행하면 이전 시점의 별도 DB를 사용할 수 있으므로 앞으로는 새 코드 폴더만 사용한다. 최신 DB 백업은 `D:\MediaArchiveData\backups`에 저장한다. `before-first-start.db`는 이전 직후 계정 8개·영상 38개·이어보기 43개를 검증한 초기 복구본이다. DB 백업에는 영상 원본·프로필 사진 등 외부 파일이 포함되지 않는다.

## 다른 PC·새 설치

1. 저장소를 클론한 뒤 `npm ci`를 실행한다.
2. `.env.example`을 `.env`로 복사해 해당 PC의 데이터 위치와 무작위 로그인 서명키를 지정한다.
3. `npx prisma generate`를 실행한다.
4. **빈 새 라이브러리만** `npx prisma db push`로 초기화한다. 기존 DB에는 무분별한 reset/db push를 하지 않는다.
5. 필요한 경우 yt-dlp·Whisper를 별도로 설치하고 `npm run dev`로 실행한다.

## 기존 데이터 이전

서버와 모든 백그라운드 작업을 종료한 뒤 기존 `.env` 상태에서 `node scripts/migrate-data.cjs <새 데이터 폴더>`를 실행한다. 스크립트는 SQLite 스냅샷·미디어 복사·DB 경로 정규화·무결성 검사·초기 백업을 수행하고 원본은 보존한다. 기존 대상 DB나 미디어 폴더에는 덮어쓰지 않는다. 성공한 후 `.env` 경로를 새 위치로 바꾼다. 중간 실패 시 원래 `.env`와 데이터로 계속 사용할 수 있다.
