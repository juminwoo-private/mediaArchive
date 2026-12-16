/** 빈 응답·HTML 오류 페이지가 JSON 파싱 오류로 표시되지 않게 한다. */
export async function privacyRequest(url: string, method: "POST" | "PATCH", body: Record<string, boolean>): Promise<{ undo?: string }> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const fallback = res.status === 401 ? "로그인 상태가 만료되었습니다. 다시 로그인해 주세요."
      : res.status === 404 ? "영상을 찾을 수 없거나 서버에 변경 사항이 반영되지 않았습니다. 새로고침해 주세요."
      : "숨기기 설정을 저장하지 못했습니다. 서버를 다시 시작한 뒤 시도해 주세요.";
    throw new Error(typeof data?.error === "string" ? data.error : `${fallback} (HTTP ${res.status})`);
  }
  if (!data) throw new Error("서버 응답을 확인하지 못했습니다. 새로고침 후 영상의 숨기기 상태를 확인해 주세요.");
  return data;
}
