# 자동 번역 자막

영어·일본어·중국어 영상의 소리를 이 PC 그래픽카드로 받아쓰고(whisper.cpp), Gemini API 또는 로그인된 Antigravity(`agy`)의 모델로 한국어로 번역해 재생 화면에 자막으로 보여 준다.

## 로그인된 Antigravity 계정으로 번역

wmux 등에서 `agy`에 로그인해 사용하는 계정을 자막 번역에도 사용할 수 있다. 서버와 같은 Windows 계정에서 `agy`를 실행하고 답변이 나오는지 확인한 뒤 `.env`에 다음을 설정한다.

```dotenv
AUTO_SUBTITLE_TRANSLATOR=antigravity-cli
# Gemini 3.8 Flash (Medium). 비워 두면 agy에 설정한 모델을 사용한다.
ANTIGRAVITY_CLI_MODEL=gemini-3.8-flash-medium
# 기본 설치 위치나 PATH에서 찾지 못할 때만 지정한다.
ANTIGRAVITY_CLI_PATH=C:/Users/사용자/AppData/Local/agy/bin/agy.exe
```

기본 설치 위치에서 자동으로 찾는 경우 `ANTIGRAVITY_CLI_PATH`는 생략한다. 서버에 설정이 반영된 뒤 기존 **번역 자막 만들기** 또는 **번역 안 된 N줄 다시 번역** 버튼을 사용한다. 진행 안내에 `Antigravity`가 표시된다. 이미 받아쓴 구간과 번역한 줄은 이어서 사용한다.

현재 열어 둔 wmux 대화에 글을 입력하거나 대화를 종료하지 않는다. 같은 로그인 계정으로 번역 묶음마다 별도의 `agy --print` 요청을 실행한다. 선택한 계정·모델의 사용 한도가 적용되며, API 키의 보호 한도와는 별개다. 로그인 토큰은 프로그램이 읽거나 복사하지 않고 `agy`가 직접 처리한다. 번역 요청에는 자막 원문·영상 제목·용어집만 넣으며 영상·음성 파일은 첨부하지 않는다.

번역은 빈 임시 작업 폴더와 세션 전용 설정(계획 모드, 도구 권한 거부, 작업 폴더 외부 접근 제한, 슬래시 명령 확장 끔)으로 실행한다. 기존 `agy` 설정 파일은 변경하지 않는다. Windows 명령행 길이를 넘는 묶음은 나눠 번역한다. CLI 실행·로그인·한도 오류가 발생해도 API로 자동 전환하지 않으며, 기존 자막을 보존한 채 오류를 표시한다.

API 방식으로 돌아가려면 `AUTO_SUBTITLE_TRANSLATOR=api`로 바꾼다. 영상 소개·착장 등 다른 Gemini API 기능의 설정은 영향을 받지 않는다. 이 연결은 현재 로그인된 `agy` 실행 파일을 사용하며, 구형 `gemini` 명령의 인증 방식을 강제하지 않는다.

## 흐름

1. 재생 화면 툴바 **번역 자막 만들기** (로그인 + 영상 수정 권한) → `POST /api/media/[id]/auto-subtitles {startSec}`
2. 서버(`lib/auto-subtitles.ts`)가 **지금 보는 위치의 2분 구간부터** 차례로 처리하고, 끝까지 가면 앞부분으로 돌아온다.
   - ffmpeg로 2분 구간을 16kHz 모노 wav로 뽑음(ASCII 임시 폴더 `%TEMP%\media-auto-subtitles\<id>`)
   - `whisper-cli.exe -l auto`로 받아쓰기. 언어는 첫 구간에서 정하고 이후 구간은 그 언어로 고정
   - 한국어 영상이면 번역하지 않고 멈춤("한국어 영상이라 번역하지 않았습니다.")
   - 빈 줄·문장부호만 있는 줄·흔한 지어낸 문장(구독 요청·시청 감사 등)·바로 앞과 같은 줄·길이 0인 줄은 버림
3. 번역은 처음 30줄만 먼저 보내 자막을 빨리 띄우고, 그다음은 150줄씩 묶어 보낸다(Gemini 호출 수 절약).
   - 줄 수가 안 맞거나 안전 필터 등으로 막히면 그 묶음을 반으로 나눠 다시 보낸다(150 → 75 → 38 → 19). 20줄 이하에서도 안 되면 그 줄만 원문으로 둔다. 같은 묶음을 다시 보내면 대개 번역되므로, 예전처럼 한 번 실패로 150줄(약 25분)이 통째로 원문으로 남지 않는다.
   - 실패하면 서버 로그에 `[auto-subtitles] N줄 번역 실패: 이유`(SAFETY·PROHIBITED_CONTENT·줄 수 N·형식 오류)를 남긴다. 자막 내용은 남기지 않는다.
   - 감탄사·숨소리도 한국어 소리로 옮기라고 지시한다(가나가 그대로 남는 줄을 줄이려고).
4. 플레이어(`components/useAutoSubtitles.ts`)는 4초마다 `GET ?after=seq`로 새로 정해진 줄만 받아 "한국어 (자동 번역)" 트랙에 넣는다. 다 만들면 폴링을 멈춘다.

그래픽카드를 오래 붙잡지 않도록 한 번에 한 영상씩 만들고(나머지는 대기), 프로그램은 낮은 우선순위로 실행한다.

## 번역 안 된 줄 다시 번역

다 만든 영상에 번역이 안 된 줄(원문 그대로이거나, 일본어 영상인데 번역에 가나가 남은 줄)이 있으면 툴바에 **번역 안 된 N줄 다시 번역** 버튼이 보인다. 누르면 그 줄만 다시 번역하고(받아쓰기는 다시 하지 않음) 플레이어 자막을 바로 바꾼다. 다시 해도 원문으로 남는 줄(이름·의성어 등)이 있으면 버튼이 그 줄 수로 남는다.

## 저장 파일 (영상 옆)

| 파일 | 내용 |
|---|---|
| `영상이름.auto-subtitles.json` | 진행 상태(감지 언어·끝낸 구간·줄·번역). 한도에 걸리거나 서버를 다시 켜도 여기서 이어서 만든다 |
| `영상이름.ko-auto.vtt` | 번역 자막 (작업이 끝나거나 멈출 때 기록) |
| `영상이름.{en·ja·zh}-auto.vtt` | 받아쓰기 원문 |

영상을 지우거나 다시 받으면 세 파일도 함께 지운다(`deleteDerivedFiles`). 일반 자막 목록에는 `-auto` 파일을 넣지 않고, 플레이어 자막 선택에 "한국어 (자동 번역)" 하나로 보인다.

## 설정 (.env)

| 키 | 설명 |
|---|---|
| `WHISPER_DIR` | whisper.cpp 폴더. `bin\Release\whisper-cli.exe`와 `models\ggml-large-v3-turbo-q8_0.bin`이 있어야 함. 없으면 버튼이 안 보임 |
| `AUTO_SUBTITLE_TRANSLATOR` | `api`(기본값) 또는 `antigravity-cli` |
| `ANTIGRAVITY_CLI_PATH`, `ANTIGRAVITY_CLI_MODEL` | 선택 사항. `agy` 실행 파일 경로와 모델 ID. 모델을 비우면 CLI 선택 모델 사용 |
| `GEMINI_API_KEY`, `GEMINI_SUMMARY_MODEL` | API 방식에서만 사용. 영상 소개와 같은 Flash-Lite 모델 사용 |
| `GEMINI_FREE_DAILY_LIMIT` | API 방식의 영상 소개·착장과 같이 쓰는 하루 보호 한도. 3시간 영상은 15~30회 정도 필요. 한도에 걸리면 멈추고, 다음 날 다시 누르면 이어서 만든다 |

## API 번역 성능 (RTX A2000 4GB 기준)

- 받아쓰기 약 35배속(2분 구간 3~4초)
- 77초 영어 영상: 버튼부터 자막 8줄 완성까지 약 13초

## API

| Method | 경로 | 기능 | 인증 |
|---|---|---|---|
| GET | `/api/media/[id]/auto-subtitles?after=seq` | `{status, progress, notice, lang, lastSeq, untranslated, cues}` | 볼 수 있는 영상 |
| POST | `/api/media/[id]/auto-subtitles` | `{startSec}`부터 만들기 시작(이미 만든 구간은 건너뜀). 다 만든 영상이면 번역 안 된 줄만 다시 번역 | 등록자·ADMIN |
| DELETE | `/api/media/[id]/auto-subtitles` | 멈춤(지금 구간을 끝내고 저장) | 등록자·ADMIN |

## 알려진 한계

- 음성 구간 판별(Silero VAD)은 쓰지 않음. 음악이 긴 영상은 지어낸 문장이 섞일 수 있어 흔한 문장만 걸러 냄
- API 기본 모델은 Flash-Lite라 요리 용어 등이 직역될 수 있음. Antigravity 방식은 선택한 CLI 모델의 결과를 사용
- 나눠 보내도 막힌 줄(20줄 이하 묶음)은 원문으로 남음 → "번역 안 된 N줄 다시 번역"으로 다시 시도
