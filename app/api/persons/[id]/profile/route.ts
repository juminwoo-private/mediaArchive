import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { forbidden, getSessionUser, isAdmin, notFound } from "@/lib/api-auth";
import { downloadWikiImage, isWikiImageUrl, normalizeWikiUrl } from "@/lib/namu-wiki";
import { MAX_SUMMARY, encodeProfileContent, ensurePersonProfileSchema, getPersonProfile, parseFacts, parseMembers } from "@/lib/person-profile";
import { MAX_PERSON_IMAGE_BYTES, writePersonImage } from "@/lib/media-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * 소개·프로필 표·멤버 저장 (관리자). body: { wikiUrl, summary, facts, members?, fetched, imageUrl? }
 * fetched: 나무위키에서 가져온 내용으로 저장하면 true (가져온 시각 기록)
 * imageUrl: 직접 올린 사진이 없을 때만 받아서 프로필 사진으로 쓴다
 */
export async function PUT(req: Request, { params }: Params) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 고칠 수 있습니다");
  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id }, select: { profileImage: true } });
  if (!person) return notFound("인물을 찾을 수 없습니다");

  const body = await req.json().catch(() => null);
  const rawUrl = String(body?.wikiUrl ?? "").trim();
  const wikiUrl = rawUrl ? normalizeWikiUrl(rawUrl) : null;
  if (rawUrl && !wikiUrl) return badRequest("나무위키(https://namu.wiki/w/…) 또는 위키백과(https://ko.wikipedia.org/wiki/…) 주소를 확인해 주세요");
  const summary = String(body?.summary ?? "").trim().slice(0, MAX_SUMMARY);
  const facts = parseFacts(body?.facts ?? []);
  if (!facts) return badRequest("프로필 항목 형식이 올바르지 않습니다");
  // 이전 버전 화면이 members를 보내지 않아도 저장된 멤버를 지우지 않는다.
  const members = body?.members === undefined ? (await getPersonProfile(id))?.members ?? [] : parseMembers(body.members);
  if (!members) return badRequest("멤버 정보 형식이나 나무위키 주소가 올바르지 않습니다");

  await ensurePersonProfileSchema();
  const data = { wikiUrl, summary, facts: encodeProfileContent(facts, members), ...(body?.fetched === true && { fetchedAt: new Date() }) };
  await prisma.personProfile.upsert({ where: { personId: id }, create: { personId: id, ...data }, update: data });

  // 사진은 덤: 받지 못해도 소개 저장은 성공으로 본다
  let photoSaved = false;
  const imageUrl = typeof body?.imageUrl === "string" ? body.imageUrl : "";
  if (imageUrl && !person.profileImage && isWikiImageUrl(imageUrl)) {
    try {
      const bytes = await downloadWikiImage(imageUrl);
      const profileImage = bytes.length <= MAX_PERSON_IMAGE_BYTES ? writePersonImage(id, bytes) : null;
      if (profileImage) {
        await prisma.person.update({ where: { id }, data: { profileImage } });
        photoSaved = true;
      }
    } catch {
      // 사진 서버 오류 등
    }
  }
  return NextResponse.json({ ok: true, photoSaved });
}

/** 소개·프로필 표 지우기 (관리자). 프로필 사진은 그대로 둔다 */
export async function DELETE(_req: Request, { params }: Params) {
  if (!isAdmin(await getSessionUser())) return forbidden("관리자만 지울 수 있습니다");
  const { id } = await params;
  await ensurePersonProfileSchema();
  await prisma.personProfile.deleteMany({ where: { personId: id } });
  return NextResponse.json({ ok: true });
}
