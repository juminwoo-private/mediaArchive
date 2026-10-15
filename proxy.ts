import { NextResponse, type NextRequest } from "next/server";

/** 기존 /media/ 정적 주소도 인증을 검사하는 파일 라우트를 거친다. */
export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.pathname = `/api/media-file/${request.nextUrl.pathname.slice("/media/".length)}`;
  return NextResponse.rewrite(url);
}

export const config = { matcher: "/media/:path*" };
