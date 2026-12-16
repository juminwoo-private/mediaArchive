"use client";

import { useEffect, useState } from "react";
import LoginLink from "@/components/LoginLink";
import { useSession } from "@/app/providers";
import { useToast } from "@/components/Toast";
import Icon from "@/components/Icon";

const MAX_LENGTH = 1000;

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

// Ctrl(⌘)+Enter로 제출
const isSubmitShortcut = (e: React.KeyboardEvent) => e.key === "Enter" && (e.ctrlKey || e.metaKey);

export default function CommentSection({ mediaId }: { mediaId: string }) {
  const session = useSession();
  const toast = useToast();
  const [comments, setComments] = useState<Comment[]>([]);
  const [total, setTotal] = useState(0);
  const [pageState, setPageState] = useState<{ mediaId: string; page: number }>({ mediaId, page: 1 });
  const page = pageState.mediaId === mediaId ? pageState.page : 1;
  const [reloadToken, setReloadToken] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [newContent, setNewContent] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editError, setEditError] = useState("");
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);

  const setPage = (next: number | ((current: number) => number)) => {
    setPageState(prev => {
      const base = prev.mediaId === mediaId ? prev.page : 1;
      const value = typeof next === "function" ? next(base) : next;
      return { mediaId, page: Math.max(1, value) };
    });
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch(`/api/comments/${mediaId}?page=${page}`, { signal: controller.signal })
      .then(res => res.json())
      .then(data => {
        if (!active) return;
        setComments(Array.isArray(data.comments) ? data.comments : []);
        setTotal(data.total ?? 0);
        setTotalPages(data.totalPages ?? 1);
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return;
        setComments([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [mediaId, page, reloadToken]);

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!newContent.trim() || submitting) return;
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
      setLoading(true);
      // 새 댓글은 최신순이므로 1페이지로 이동
      if (page !== 1) setPage(1);
      else setReloadToken(n => n + 1);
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
    setConfirmingDeleteId(null);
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
      setLoading(true);
      setReloadToken(n => n + 1);
    } catch {
      setEditError("수정에 실패했습니다");
    }
  }

  async function handleDelete(commentId: string) {
    setConfirmingDeleteId(null);
    try {
      const res = await fetch(`/api/comments/${mediaId}/${commentId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast("댓글 삭제에 실패했습니다", "error");
        return;
      }
      toast("댓글을 삭제했습니다", "success");
      setLoading(true);
      // 현재 페이지에 댓글이 1개뿐이었고 1페이지가 아니면 이전 페이지로
      const newPage = comments.length === 1 && page > 1 ? page - 1 : page;
      if (newPage !== page) setPage(newPage);
      else setReloadToken(n => n + 1);
    } catch {
      toast("댓글 삭제에 실패했습니다", "error");
    }
  }

  const canModify = (comment: Comment) =>
    session && comment.user.id === session.id;
  const canDelete = (comment: Comment) =>
    session && (comment.user.id === session.id || session.role === "ADMIN");

  return (
    <section className="comments" aria-labelledby="comments-title">
      <h2 className="section-title" id="comments-title">
        <Icon name="messageCircle" size={19} />
        댓글
        {total > 0 && <span className="count-pill">{total.toLocaleString()}</span>}
      </h2>

      {/* 댓글 작성 폼 */}
      {session ? (
        <form onSubmit={handleSubmit} className="comment-form">
          <span className="avatar hide-mobile" aria-hidden="true">{session.username.charAt(0)}</span>
          <div className="comment-form-main">
            <textarea
              className="input-field"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => { if (isSubmitShortcut(e)) handleSubmit(); }}
              placeholder="댓글을 입력하세요..."
              aria-label="댓글 내용"
              maxLength={MAX_LENGTH}
              rows={3}
            />
            {submitError && <p className="field-error" role="alert">{submitError}</p>}
            <div className="comment-form-footer">
              <span className="char-count">
                {newContent.length.toLocaleString()} / {MAX_LENGTH.toLocaleString()}
                <span className="hide-mobile"> · Ctrl+Enter로 등록</span>
              </span>
              <button
                type="submit"
                disabled={submitting || !newContent.trim()}
                className="btn btn-primary btn-sm"
              >
                {submitting ? <span className="spinner" /> : <Icon name="messageCircle" size={15} />}
                {submitting ? "작성 중..." : "작성"}
              </button>
            </div>
          </div>
        </form>
      ) : session === null ? (
        <div className="card login-prompt">
          <span>댓글을 작성하려면 로그인하세요.</span>
          <LoginLink className="btn btn-primary btn-sm">
            <Icon name="logIn" size={15} />
            로그인
          </LoginLink>
        </div>
      ) : null}

      {/* 댓글 목록 */}
      {loading ? (
        <div aria-busy="true" aria-label="댓글을 불러오는 중">
          {[0, 1].map(i => (
            <div key={i} className="comment">
              <span className="skeleton avatar" />
              <div className="comment-main" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="skeleton skeleton-text" style={{ width: 140 }} />
                <div className="skeleton skeleton-text" style={{ width: "75%" }} />
              </div>
            </div>
          ))}
        </div>
      ) : comments.length === 0 ? (
        <div className="empty-state" style={{ margin: 0, padding: "2rem 1rem" }}>
          <p className="empty-state-desc">첫 번째 댓글을 남겨보세요.</p>
        </div>
      ) : (
        <ul className="comment-list">
          {comments.map((comment) => (
            <li key={comment.id} className="comment">
              <span className="avatar" aria-hidden="true">{comment.user.username.charAt(0)}</span>
              <div className="comment-main">
                <div className="comment-head">
                  <span className="comment-author">{comment.user.username}</span>
                  {comment.user.role === "ADMIN" && <span className="nav-role-badge">관리자</span>}
                  <time className="comment-time" dateTime={comment.createdAt} title={new Date(comment.createdAt).toLocaleString("ko-KR")}>
                    {formatDate(comment.createdAt)}
                    {comment.updatedAt !== comment.createdAt && " (수정됨)"}
                  </time>
                </div>

                {editingId === comment.id ? (
                  <div className="comment-edit">
                    <textarea
                      className="input-field"
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      onKeyDown={(e) => {
                        if (isSubmitShortcut(e)) handleEdit(comment.id);
                        if (e.key === "Escape") cancelEdit();
                      }}
                      aria-label="댓글 수정"
                      maxLength={MAX_LENGTH}
                      rows={3}
                      autoFocus
                    />
                    {editError && <p className="field-error" role="alert">{editError}</p>}
                    <div className="comment-edit-actions">
                      <button type="button" onClick={cancelEdit} className="btn btn-ghost btn-sm">
                        취소
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEdit(comment.id)}
                        disabled={!editContent.trim()}
                        className="btn btn-primary btn-sm"
                      >
                        저장
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="comment-body">{comment.content}</p>
                    {(canModify(comment) || canDelete(comment)) && confirmingDeleteId !== comment.id && (
                      <div className="comment-actions">
                        {canModify(comment) && (
                          <button type="button" onClick={() => startEdit(comment)} className="btn btn-ghost btn-sm">
                            <Icon name="pencil" size={13} />
                            수정
                          </button>
                        )}
                        {canDelete(comment) && (
                          <button type="button" onClick={() => setConfirmingDeleteId(comment.id)} className="btn btn-danger-ghost btn-sm">
                            <Icon name="trash" size={13} />
                            삭제
                          </button>
                        )}
                      </div>
                    )}
                    {confirmingDeleteId === comment.id && (
                      <div className="comment-confirm" role="group" aria-label="댓글 삭제 확인">
                        <span>댓글을 삭제하시겠습니까?</span>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmingDeleteId(null)}>
                          취소
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDelete(comment.id)}>
                          삭제
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* 페이지네이션 */}
      {totalPages > 1 && (
        <nav className="pagination" aria-label="댓글 페이지" style={{ marginTop: "1.25rem" }}>
          <button
            type="button"
            className="page-btn"
            onClick={() => { setLoading(true); setPage(p => p - 1); }}
            disabled={page <= 1}
            aria-label="이전 댓글 페이지"
          >
            <Icon name="chevronLeft" size={16} />
            이전
          </button>
          <span className="page-ellipsis">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            className="page-btn"
            onClick={() => { setLoading(true); setPage(p => p + 1); }}
            disabled={page >= totalPages}
            aria-label="다음 댓글 페이지"
          >
            다음
            <Icon name="chevronRight" size={16} />
          </button>
        </nav>
      )}
    </section>
  );
}
