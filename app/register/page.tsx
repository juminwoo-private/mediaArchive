"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Icon from "@/components/Icon";

export default function Register() {
  const router = useRouter();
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
      console.log("Starting registration request for:", username);

      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true"
        },
        body: JSON.stringify({ username, password })
      });

      console.log("Registration response received:", res.status);

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setError(data?.error || `회원가입 서버 오류가 발생했습니다. 서버 창의 오류를 확인하고 최신 배포본으로 다시 실행해 주세요. (HTTP ${res.status})`);
        setLoading(false);
        return;
      }

      if (!data?.success) {
        setError("서버 응답을 확인하지 못했습니다. 로그인 화면에서 가입 여부를 확인해 주세요.");
        return;
      }

      console.log("Registration successful, redirecting...");
      window.location.href = "/";
    } catch (err: unknown) {
      console.error("Caught error during register/login:", err);
      setError((err as Error).message || String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo" aria-hidden="true">
          <Icon name="userPlus" size={22} />
        </div>
        <h1 className="auth-title">회원가입</h1>
        <p className="auth-subtitle">새 계정을 만들고 나만의 미디어 보관함을 시작하세요.</p>

        <form onSubmit={handleSubmit} className="auth-form">
          {error && (
            <div className="alert alert-error" role="alert">
              <Icon name="alertCircle" size={18} />
              <div className="alert-body">{error}</div>
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="register-username">아이디</label>
            <div className="input-group">
              <Icon name="user" size={17} className="input-icon" />
              <input
                id="register-username"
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
            <label className="field-label" htmlFor="register-password">
              비밀번호 <span className="field-optional">6자 이상</span>
            </label>
            <div className="input-group has-action">
              <Icon name="lock" size={17} className="input-icon" />
              <input
                id="register-password"
                type={showPassword ? "text" : "password"}
                className="input-field"
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={6}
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
            {loading ? "가입 중..." : "회원가입"}
          </button>
        </form>

        <p className="auth-switch">
          이미 계정이 있으신가요? <Link href="/login" className="text-link">로그인</Link>
        </p>
      </div>
    </div>
  );
}
