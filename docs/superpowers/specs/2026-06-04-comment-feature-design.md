# 댓글 기능 설계 — 동영상 재생 페이지

**날짜**: 2026-06-04  
**범위**: `/play/[id]` 페이지에 댓글 작성/수정/삭제 기능 추가

---

## 요구사항

- 로그인한 사용자만 댓글 작성 가능
- 본인 댓글만 수정/삭제 가능
- ADMIN은 모든 댓글 삭제 가능
- 댓글 목록은 최신순으로 표시

---

## DB 스키마

`prisma/schema.prisma`에 `Comment` 모델 추가:

```prisma
model Comment {
  id        String   @id @default(uuid())
  content   String
  mediaId   String
  media     Media    @relation(fields: [mediaId], references: [id], onDelete: Cascade)
  userId    String
  user      User     @relation(fields: [userId], references: [id])
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

`Media` 모델에 `comments Comment[]` 추가.  
`User` 모델에 `comments Comment[]` 추가.

Prisma 마이그레이션 실행 필요: `npx prisma migrate dev --name add-comments`

---

## API 라우트

### `app/api/comments/[mediaId]/route.ts`

| Method | 설명 | 인증 |
|--------|------|------|
| GET | 해당 미디어의 댓글 목록 반환 (최신순, user 정보 포함) | 불필요 |
| POST | 댓글 작성 (`content` 필드 필요) | 로그인 필요 |

### `app/api/comments/[mediaId]/[commentId]/route.ts`

| Method | 설명 | 인증 |
|--------|------|------|
| PATCH | 댓글 내용 수정 (`content` 필드) | 본인만 |
| DELETE | 댓글 삭제 | 본인 또는 ADMIN |

모든 인증은 `lib/session.ts`의 `getSession()`으로 처리.

---

## 컴포넌트 구조

```
app/play/[id]/page.tsx                 (Server Component — 기존 유지)
  └─ components/CommentSection.tsx     (Client Component, "use client")
       ├─ CommentForm                  (인라인 — 입력 폼 or 로그인 안내)
       └─ CommentList                  (인라인 — 댓글 목록, 수정/삭제 버튼)
```

`CommentSection`은 `mediaId: string` prop 하나만 받음.

---

## 데이터 흐름

1. `CommentSection` 마운트 → `/api/auth/session` + `/api/comments/[mediaId]` 병렬 fetch
2. **작성**: textarea 입력 → POST → 응답 댓글을 목록 앞에 추가 (optimistic 없음, 재fetch)
3. **수정**: 수정 버튼 → 해당 댓글을 textarea로 전환 → PATCH → 목록 갱신
4. **삭제**: 삭제 버튼 → window.confirm → DELETE → 목록에서 제거

---

## UI 동작

### 비로그인 상태
```
[댓글 N개]
──────────────────────────────
댓글을 작성하려면 로그인하세요.  [로그인]
──────────────────────────────
[댓글 목록 — 읽기 전용]
```

### 로그인 상태
```
[댓글 N개]
──────────────────────────────
[textarea: 댓글을 입력하세요...]
                        [작성]
──────────────────────────────
[username] · 방금 전
내용 텍스트
                    [수정] [삭제]   ← 본인 댓글만 표시
                                    ← ADMIN은 [삭제]만 추가
```

### 수정 모드 (인라인)
```
[username] · 방금 전
[textarea: 기존 내용]
              [취소] [저장]
```

---

## 에러 처리

- 빈 댓글 제출 시 클라이언트에서 차단 (공백 trim 후 검사)
- API 오류 시 폼 아래 에러 메시지 표시
- 댓글 최대 길이: 1000자 (DB 제약 없음, 클라이언트 maxLength)
- 세션 만료 시 401 반환 → "로그인이 필요합니다" 안내

---

## 스타일

기존 CSS 변수(`--card-bg`, `--card-border`, `--primary`, `--muted` 등) 활용.  
별도 CSS 파일 추가 없이 inline style로 처리 (기존 페이지 패턴 일치).
