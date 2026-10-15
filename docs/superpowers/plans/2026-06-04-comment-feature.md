# Comment Feature Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 동영상 재생 페이지(`/play/[id]`)에 로그인 사용자만 작성 가능한 댓글 기능(작성/수정/삭제) 추가

**Architecture:** Server Component인 재생 페이지는 그대로 유지하고 `CommentSection` Client Component를 추가한다. 댓글 CRUD는 `/api/comments/[mediaId]`와 `/api/comments/[mediaId]/[commentId]` API 라우트로 처리. 세션 확인은 기존 `getSession()` 패턴 사용.

**Tech Stack:** Next.js 16 (App Router), Prisma + SQLite, jose JWT (기존 세션), TypeScript, inline CSS (기존 패턴)

---

## File Map

| 작업 | 파일 |
|------|------|
| 생성 | `app/api/comments/[mediaId]/route.ts` |
| 생성 | `app/api/comments/[mediaId]/[commentId]/route.ts` |
| 생성 | `components/CommentSection.tsx` |
| 수정 | `prisma/schema.prisma` |
| 수정 | `app/play/[id]/page.tsx` |

---

### Task 1: Prisma 스키마에 Comment 모델 추가 + 마이그레이션

**Files:**
- Modify: `prisma/schema.prisma`

- [ ] **Step 1: Comment 모델 추가**

`prisma/schema.prisma`의 `User` 모델에 `comments Comment[]` 관계 필드를, `Media` 모델에 `comments Comment[]` 관계 필드를 추가하고, 파일 끝에 `Comment` 모델을 추가한다.

`User` 모델 수정 (기존 `medias Media[]` 아래에 추가):
```prisma
model User {
  id        String   @id @default(uuid())
  username  String   @unique
  password  String
  role      String   @default("USER")
  createdAt DateTime @default(now())
  medias    Media[]
  comments  Comment[]
}
```

`Media` 모델 수정 (기존 `tags MediaTag[]` 아래에 추가):
```prisma
model Media {
  id            String     @id @default(uuid())
  title         String
  filePath      String
  thumbnailPath String?
  sourceUrl     String?
  memo          String?
  recordedAt    DateTime?
  type          String
  personId      String?
  person        Person?    @relation(fields: [personId], references: [id])
  createdAt     DateTime   @default(now())
  viewCount     Int        @default(0)
  userId        String?
  user          User?      @relation(fields: [userId], references: [id])
  tags          MediaTag[]
  comments      Comment[]
}
```

파일 끝에 `Comment` 모델 추가:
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

- [ ] **Step 2: 마이그레이션 실행**

```powershell
npx prisma migrate dev --name add-comments
```

Expected output:
```
✔ Generated Prisma Client (...)
```

- [ ] **Step 3: 마이그레이션 확인**

```powershell
npx prisma studio
```

브라우저에서 `Comment` 테이블이 생성됐는지 확인. 확인 후 Ctrl+C로 종료.

- [ ] **Step 4: 커밋**

```powershell
git -C "D:\Myproject" add prisma/schema.prisma prisma/migrations
git -C "D:\Myproject" commit -m "feat: add Comment model to prisma schema"
```

---

### Task 2: 댓글 목록 조회 + 작성 API 라우트

**Files:**
- Create: `app/api/comments/[mediaId]/route.ts`

- [ ] **Step 1: 파일 생성**

`app/api/comments/[mediaId]/route.ts` 파일을 다음 내용으로 생성:

```typescript
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  try {
    const { mediaId } = await params;
    const comments = await prisma.comment.findMany({
      where: { mediaId },
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, username: true, role: true } },
      },
    });
    return NextResponse.json(comments);
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    }

    const { mediaId } = await params;
    const { content } = await req.json();

    if (!content || !content.trim()) {
      return NextResponse.json({ error: "댓글 내용을 입력하세요" }, { status: 400 });
    }
    if (content.trim().length > 1000) {
      return NextResponse.json({ error: "댓글은 1000자 이하로 입력하세요" }, { status: 400 });
    }

    const comment = await prisma.comment.create({
      data: {
        content: content.trim(),
        mediaId,
        userId: session.id,
      },
      include: {
        user: { select: { id: true, username: true, role: true } },
      },
    });

    return NextResponse.json(comment, { status: 201 });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
```

- [ ] **Step 2: GET API 수동 테스트**

dev 서버가 실행 중인 상태에서:

```powershell
# 실제 존재하는 mediaId로 교체 (npx prisma studio에서 확인)
curl -s http://localhost:3000/api/comments/MEDIA_ID_HERE | ConvertFrom-Json
```

Expected: 빈 배열 `[]` 반환

- [ ] **Step 3: POST API 수동 테스트 (인증 없이 → 401 확인)**

```powershell
curl -s -X POST http://localhost:3000/api/comments/MEDIA_ID_HERE `
  -H "Content-Type: application/json" `
  -d '{"content":"테스트 댓글"}' | ConvertFrom-Json
```

Expected: `{ error: "로그인이 필요합니다" }`와 status 401

- [ ] **Step 4: 커밋**

```powershell
git -C "D:\Myproject" add app/api/comments
git -C "D:\Myproject" commit -m "feat: add GET and POST comment API routes"
```

---

### Task 3: 댓글 수정 + 삭제 API 라우트

**Files:**
- Create: `app/api/comments/[mediaId]/[commentId]/route.ts`

- [ ] **Step 1: 파일 생성**

`app/api/comments/[mediaId]/[commentId]/route.ts` 파일을 다음 내용으로 생성:

```typescript
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ mediaId: string; commentId: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    }

    const { commentId } = await params;
    const { content } = await req.json();

    if (!content || !content.trim()) {
      return NextResponse.json({ error: "댓글 내용을 입력하세요" }, { status: 400 });
    }
    if (content.trim().length > 1000) {
      return NextResponse.json({ error: "댓글은 1000자 이하로 입력하세요" }, { status: 400 });
    }

    const existing = await prisma.comment.findUnique({ where: { id: commentId } });
    if (!existing) {
      return NextResponse.json({ error: "댓글을 찾을 수 없습니다" }, { status: 404 });
    }
    if (existing.userId !== session.id) {
      return NextResponse.json({ error: "본인 댓글만 수정할 수 있습니다" }, { status: 403 });
    }

    const updated = await prisma.comment.update({
      where: { id: commentId },
      data: { content: content.trim() },
      include: {
        user: { select: { id: true, username: true, role: true } },
      },
    });

    return NextResponse.json(updated);
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ mediaId: string; commentId: string }> }
) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    }

    const { commentId } = await params;

    const existing = await prisma.comment.findUnique({ where: { id: commentId } });
    if (!existing) {
      return NextResponse.json({ error: "댓글을 찾을 수 없습니다" }, { status: 404 });
    }

    const isOwner = existing.userId === session.id;
    const isAdmin = session.role === "ADMIN";

    if (!isOwner && !isAdmin) {
      return NextResponse.json({ error: "삭제 권한이 없습니다" }, { status: 403 });
    }

    await prisma.comment.delete({ where: { id: commentId } });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
```

- [ ] **Step 2: 수동 테스트 — 존재하지 않는 댓글 삭제 시 404 확인**

```powershell
curl -s -X DELETE `
  http://localhost:3000/api/comments/MEDIA_ID_HERE/nonexistent-id `
  | ConvertFrom-Json
```

Expected: `{ error: "로그인이 필요합니다" }` (세션 없으므로 401)

- [ ] **Step 3: 커밋**

```powershell
git -C "D:\Myproject" add "app/api/comments"
git -C "D:\Myproject" commit -m "feat: add PATCH and DELETE comment API routes"
```

---

### Task 4: CommentSection 클라이언트 컴포넌트

**Files:**
- Create: `components/CommentSection.tsx`

- [ ] **Step 1: 파일 생성**

`components/CommentSection.tsx`를 다음 내용으로 생성:

```typescript
"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/app/providers";

type CommentUser = { id: string; username: string; role: string };
type Comment = {
  id: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  user: CommentUser;
};

function formatDate(dateStr: string) {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "방금 전";
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}일 전`;
  return date.toLocaleDateString("ko-KR");
}

export default function CommentSection({ mediaId }: { mediaId: string }) {
  const session = useSession();
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [newContent, setNewContent] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editError, setEditError] = useState("");

  useEffect(() => {
    fetchComments();
  }, [mediaId]);

  async function fetchComments() {
    setLoading(true);
    try {
      const res = await fetch(`/api/comments/${mediaId}`);
      const data = await res.json();
      setComments(Array.isArray(data) ? data : []);
    } catch {
      setComments([]);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newContent.trim()) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch(`/api/comments/${mediaId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: newContent }),
      });
      if (!res.ok) {
        const data = await res.json();
        setSubmitError(data.error || "댓글 작성에 실패했습니다");
        return;
      }
      setNewContent("");
      await fetchComments();
    } catch {
      setSubmitError("댓글 작성에 실패했습니다");
    } finally {
      setSubmitting(false);
    }
  }

  function startEdit(comment: Comment) {
    setEditingId(comment.id);
    setEditContent(comment.content);
    setEditError("");
  }

  function cancelEdit() {
    setEditingId(null);
    setEditContent("");
    setEditError("");
  }

  async function handleEdit(commentId: string) {
    if (!editContent.trim()) return;
    setEditError("");
    try {
      const res = await fetch(`/api/comments/${mediaId}/${commentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: editContent }),
      });
      if (!res.ok) {
        const data = await res.json();
        setEditError(data.error || "수정에 실패했습니다");
        return;
      }
      setEditingId(null);
      await fetchComments();
    } catch {
      setEditError("수정에 실패했습니다");
    }
  }

  async function handleDelete(commentId: string) {
    if (!window.confirm("댓글을 삭제하시겠습니까?")) return;
    try {
      const res = await fetch(`/api/comments/${mediaId}/${commentId}`, {
        method: "DELETE",
      });
      if (!res.ok) return;
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch {
      // silently ignore
    }
  }

  const canModify = (comment: Comment) =>
    session && comment.user.id === session.id;
  const canDelete = (comment: Comment) =>
    session && (comment.user.id === session.id || session.role === "ADMIN");

  return (
    <div style={{ marginTop: "2rem", borderTop: "1px solid var(--card-border)", paddingTop: "1.5rem" }}>
      <h3 style={{ marginBottom: "1.25rem", fontSize: "1.1rem", fontWeight: 600 }}>
        댓글 {comments.length > 0 ? `${comments.length}개` : ""}
      </h3>

      {/* 댓글 작성 폼 */}
      {session ? (
        <form onSubmit={handleSubmit} style={{ marginBottom: "1.5rem" }}>
          <textarea
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="댓글을 입력하세요..."
            maxLength={1000}
            rows={3}
            style={{
              width: "100%",
              padding: "0.8rem 1rem",
              background: "var(--card-bg)",
              border: "1px solid var(--card-border)",
              borderRadius: "var(--radius)",
              color: "var(--foreground)",
              fontSize: "0.95rem",
              resize: "vertical",
              fontFamily: "inherit",
              marginBottom: "0.5rem",
            }}
          />
          {submitError && (
            <p style={{ color: "var(--danger)", fontSize: "0.85rem", marginBottom: "0.5rem" }}>
              {submitError}
            </p>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              type="submit"
              disabled={submitting || !newContent.trim()}
              className="btn-primary"
              style={{ padding: "0.5rem 1.2rem", fontSize: "0.9rem", opacity: submitting || !newContent.trim() ? 0.6 : 1 }}
            >
              {submitting ? "작성 중..." : "작성"}
            </button>
          </div>
        </form>
      ) : (
        <div style={{
          padding: "1rem",
          background: "var(--card-bg)",
          border: "1px solid var(--card-border)",
          borderRadius: "var(--radius)",
          marginBottom: "1.5rem",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}>
          <span style={{ color: "var(--muted)", fontSize: "0.95rem" }}>
            댓글을 작성하려면 로그인하세요.
          </span>
          <a href="/login" className="btn-primary" style={{ fontSize: "0.85rem", padding: "0.4rem 1rem", color: "white" }}>
            로그인
          </a>
        </div>
      )}

      {/* 댓글 목록 */}
      {loading ? (
        <p style={{ color: "var(--muted)", textAlign: "center" }}>불러오는 중...</p>
      ) : comments.length === 0 ? (
        <p style={{ color: "var(--muted)", textAlign: "center", padding: "2rem 0" }}>
          첫 번째 댓글을 남겨보세요.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {comments.map((comment) => (
            <div
              key={comment.id}
              style={{
                padding: "1rem",
                background: "var(--card-bg)",
                border: "1px solid var(--card-border)",
                borderRadius: "var(--radius)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                <span style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                  {comment.user.username}
                  {comment.user.role === "ADMIN" && (
                    <span className="badge" style={{ marginLeft: "0.4rem", fontSize: "0.7rem" }}>ADMIN</span>
                  )}
                </span>
                <span style={{ color: "var(--muted)", fontSize: "0.8rem" }}>
                  {formatDate(comment.createdAt)}
                  {comment.updatedAt !== comment.createdAt && " (수정됨)"}
                </span>
              </div>

              {editingId === comment.id ? (
                <div>
                  <textarea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    maxLength={1000}
                    rows={3}
                    style={{
                      width: "100%",
                      padding: "0.6rem 0.8rem",
                      background: "var(--background)",
                      border: "1px solid var(--primary)",
                      borderRadius: "8px",
                      color: "var(--foreground)",
                      fontSize: "0.9rem",
                      resize: "vertical",
                      fontFamily: "inherit",
                      marginBottom: "0.5rem",
                    }}
                  />
                  {editError && (
                    <p style={{ color: "var(--danger)", fontSize: "0.8rem", marginBottom: "0.4rem" }}>
                      {editError}
                    </p>
                  )}
                  <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
                    <button
                      onClick={cancelEdit}
                      style={{ padding: "0.3rem 0.8rem", color: "var(--muted)", fontSize: "0.85rem", border: "1px solid var(--card-border)", borderRadius: "8px" }}
                    >
                      취소
                    </button>
                    <button
                      onClick={() => handleEdit(comment.id)}
                      disabled={!editContent.trim()}
                      className="btn-primary"
                      style={{ padding: "0.3rem 0.8rem", fontSize: "0.85rem", opacity: !editContent.trim() ? 0.6 : 1 }}
                    >
                      저장
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p style={{ fontSize: "0.95rem", lineHeight: 1.6, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {comment.content}
                  </p>
                  <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end", marginTop: "0.6rem" }}>
                    {canModify(comment) && (
                      <button
                        onClick={() => startEdit(comment)}
                        style={{ color: "var(--muted)", fontSize: "0.8rem", padding: "0.2rem 0.5rem", border: "1px solid var(--card-border)", borderRadius: "6px" }}
                      >
                        수정
                      </button>
                    )}
                    {canDelete(comment) && (
                      <button
                        onClick={() => handleDelete(comment.id)}
                        style={{ color: "var(--danger)", fontSize: "0.8rem", padding: "0.2rem 0.5rem", border: "1px solid var(--card-border)", borderRadius: "6px" }}
                      >
                        삭제
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: TypeScript 오류 확인**

```powershell
npx tsc --noEmit 2>&1 | Select-Object -First 20
```

오류가 없거나 댓글 기능과 무관한 기존 오류만 있어야 함.

- [ ] **Step 3: 커밋**

```powershell
git -C "D:\Myproject" add components/CommentSection.tsx
git -C "D:\Myproject" commit -m "feat: add CommentSection client component"
```

---

### Task 5: 재생 페이지에 CommentSection 통합

**Files:**
- Modify: `app/play/[id]/page.tsx`

- [ ] **Step 1: CommentSection import 추가 및 페이지에 삽입**

`app/play/[id]/page.tsx`를 다음 내용으로 교체:

```typescript
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import fs from "fs";
import path from "path";
import CommentSection from "@/components/CommentSection";

export default async function PlayMedia({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const media = await prisma.media.update({
    where: { id },
    data: { viewCount: { increment: 1 } }
  }).catch(() => null);
  if (!media) return <div className="text-center mt-4">Media not found</div>;

  let fileExists = false;
  if (media.filePath) {
    let fullPath = media.filePath;
    if (fullPath.startsWith("/media/")) {
      fullPath = path.join(process.cwd(), "public", fullPath.replace(/^\//, ""));
    }
    fileExists = fs.existsSync(fullPath);
  }

  if (!fileExists) {
    if (media.sourceUrl) {
      redirect(media.sourceUrl);
    } else {
      return <div className="text-center mt-4 text-danger">Video file not found and no source URL available.</div>;
    }
  }

  return (
    <div style={{ maxWidth: "1000px", margin: "0 auto" }}>
      <h2 style={{ marginBottom: "1rem" }}>{media.title}</h2>

      <div style={{ position: "relative", width: "100%", aspectRatio: "16/9", backgroundColor: "#000", borderRadius: "var(--radius)", overflow: "hidden" }}>
        <video
          controls
          autoPlay
          src={`/api/stream?id=${media.id}&type=video`}
          style={{ width: "100%", height: "100%" }}
        />
      </div>

      <div style={{ marginTop: "1rem" }}>
        <a href={media.sourceUrl || "#"} target="_blank" className="badge" style={{ textDecoration: "none", backgroundColor: "var(--card-border)", color: "var(--foreground)" }}>
          View Original Source
        </a>
      </div>

      <CommentSection mediaId={id} />
    </div>
  );
}
```

- [ ] **Step 2: 브라우저에서 동작 확인**

1. `http://localhost:3000`에서 동영상 클릭
2. 재생 페이지 하단에 "댓글" 섹션이 표시되는지 확인
3. 로그인하지 않은 상태에서 "로그인하세요" 안내 표시 확인
4. 로그인 후 댓글 작성 → 목록에 표시 확인
5. 작성한 댓글에 수정/삭제 버튼 표시 확인
6. 수정 후 "(수정됨)" 표시 확인
7. 삭제 시 confirm 후 목록에서 제거 확인

- [ ] **Step 3: 커밋**

```powershell
git -C "D:\Myproject" add "app/play/[id]/page.tsx"
git -C "D:\Myproject" commit -m "feat: integrate CommentSection into play page"
```
