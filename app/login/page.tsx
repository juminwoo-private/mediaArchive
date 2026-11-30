"use client";

import { useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "true" },
        body: JSON.stringify({ username, password })
      });

      if (!res.ok) {
        if (res.status === 401) setError("아이디 또는 비밀번호가 올바르지 않습니다.");
        else if (res.status === 429) setError("로그인 시도가 많습니다. 잠시 뒤 다시 시도해 주세요.");
        else if (res.status === 400) setError("아이디와 비밀번호를 확인해 주세요.");
        else setError("로그인 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
      } else {
        const requested = new URLSearchParams(window.location.search).get("artist");
        window.location.href = requested && /^\/persons\/[^/\\?#]+(?:[?#].*)?$/.test(requested) ? requested : "/";
      }
    } catch {
      setError("서버에 연결할 수 없습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo" aria-hidden="true">
          <Icon name="logIn" size={22} />
        </div>
        <h1 className="auth-title">로그인</h1>
        <p className="auth-subtitle">계정에 로그인하고 라이브러리를 관리하세요.</p>

        <form onSubmit={handleSubmit} className="auth-form">
          {error && (
            <div className="alert alert-error" role="alert">
              <Icon name="alertCircle" size={18} />
              <div className="alert-body">{error}</div>
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="login-username">아이디</label>
            <div className="input-group">
              <Icon name="user" size={17} className="input-icon" />
              <input
                id="login-username"
                type="text"
                className="input-field"
                value={username}
                onChange={e => setUsername(e.target.value)}
                autoComplete="username"
                autoFocus
                required
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="login-password">비밀번호</label>
            <div className="input-group has-action">
              <Icon name="lock" size={17} className="input-icon" />
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                className="input-field"
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <span className="input-action">
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 표시"}
                  aria-pressed={showPassword}
                  title={showPassword ? "비밀번호 숨기기" : "비밀번호 표시"}
                >
                  <Icon name={showPassword ? "eyeOff" : "eye"} size={17} />
                </button>
              </span>
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading}>
            {loading && <span className="spinner" />}
            {loading ? "로그인 중..." : "로그인"}
          </button>
        </form>

        <p className="auth-switch">
          계정이 없으신가요? <Link href="/register" className="text-link">회원가입</Link>
        </p>
      </div>
    </div>
  );
}
