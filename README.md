# Media Archive

## 개발·데이터 설정

현재 PC의 개발 폴더는 `D:\mediaArchive`, 실제 DB·사진·번역 도구는 `D:\MediaArchiveData`를 사용합니다. `.env`의 데이터 경로를 확인한 후 `npm run dev`로 실행합니다. 접속 주소는 `http://localhost:7788`입니다. 같은 DB를 쓰는 중복 서버는 시작을 거부합니다. 새 PC에서는 의존성 설치·환경 변수 설정·DB 초기화가 필요하므로 [새 설치·데이터 이전·복구 안내](docs/data-and-runtime.md)를 먼저 확인하세요.

관리자 설정에서 데이터 경로·작업 상태·최근 백업·가입 허용·폴더 가져오기·복원·휴지통을 관리합니다. [추가 기능 사용 안내](docs/improvements.md)

## 현재 PC의 영상 목록을 유지하는 배포판

`npm run package:local`로 `dist/MediaServer-Local.zip`을 생성합니다. 압축을 풀고 개발 서버를 종료한 뒤 `start.bat`을 실행하고 기존 계정으로 로그인하세요.

현재 개발 DB는 배포판 밖의 `D:\MediaArchiveData\library.db`입니다. 과거 `D:\MyProject`에 설치한 배포판은 이전 시점의 DB 사본이며 최신 개발 DB와 자동 동기화되지 않습니다. 기존 설치의 설명은 `docs/troubleshooting-portable-package.md`에 남아 있습니다.

처음 생성할 때 계정·영상 목록·재생목록·즐겨찾기·댓글·이어보기 위치를 별도 DB에 복사합니다. 영상·썸네일·자막은 이 PC의 원래 파일 경로로 연결하므로 원래 폴더를 유지해야 합니다. 이후 DB 변경은 개발판과 자동 동기화되지 않습니다. 일반 삭제는 휴지통으로 이동하고, **영구 삭제하면 연결된 원래 파일도 삭제**됩니다. 대기·진행 중 다운로드는 복사본에서 취소 처리합니다.

`dist/MediaServer-Local`이 이미 있으면 같은 명령으로 해당 배포판의 코드만 업데이트합니다. 배포판 DB·영상·로그인 키·실행 설정을 유지하고, 개발판 DB로 덮어쓰지 않습니다. 교체 전 이전 코드와 DB를 `dist/MediaServer-Local-backup-날짜-식별자`에 백업합니다. 실행 중인 해당 서버는 자동으로 재시작하며, 빌드 실패 시 기존 서버를 유지하고 복사·실행 실패 시 이전 코드를 복구합니다. 다운로드가 대기 또는 진행 중이면 먼저 완료·취소하세요. 새 ZIP은 업데이트 시점의 배포판 데이터를 담고 이전 ZIP도 백업합니다.

개인 정보가 포함된 현재 PC 전용 패키지입니다. 다른 사람에게 전달할 빈 라이브러리 배포판은 기존 `npm run package`를 사용하세요.

검증: `node --test tests/local-library.test.cjs tests/local-package-update.test.cjs`

개발판과 배포판은 서로 다른 DB를 사용하므로 같은 포트에서 함께 실행하지 마세요. Windows에서 개발판의 IPv6 주소와 배포판의 IPv4 주소가 동시에 열리면 `localhost`와 PC IP에서 서로 다른 목록이 보일 수 있습니다. `npm run dev`/`npm run start`는 배포판과 동일한 IPv4 주소(`0.0.0.0`)를 명시해 같은 포트로 중복 실행되는 것을 막습니다. 배포판을 사용할 때는 개발 서버를 종료하고 `dist/MediaServer-Local/start.bat`으로 실행하세요.

## 무대 착장 사진·상품 정보

재생 화면 아래 **무대 착장**에서 현재 장면 저장·사진 후보 자동 추출·설명·브랜드·출처·판매 링크를 관리합니다. 광고·제휴 표시는 착용품 확인 상태와 별도로 표시합니다. Gemini 설명 생성과 Google Vision 이미지 검색은 실행 폴더의 API 설정이 필요하며, 직접 편집과 검색 링크는 설정 없이 사용할 수 있습니다. [사용 방법 및 연결 설정](docs/outfits.md)

## 자동 번역 자막

영어·일본어·중국어 영상은 재생 화면 툴바의 **번역 자막 만들기**로 이 PC 그래픽카드(whisper.cpp)가 받아쓰고 Gemini가 한국어로 번역한 자막을 볼 수 있습니다. 지금 보는 위치부터 만들어 번역되는 대로 자막이 나타납니다. 실행 폴더 `.env`에 `WHISPER_DIR`와 Gemini 설정이 필요합니다. [동작 방식 및 설정](docs/auto-subtitles.md)

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
