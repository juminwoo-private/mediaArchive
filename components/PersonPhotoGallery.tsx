"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { formatFileSize } from "@/lib/format-file-size";
import {
  PHOTO_CATEGORIES,
  personPhotoProxySrc,
  photoCategoryLabel,
  photoSaveMessage,
  type PersonPhotoItem,
  type PhotoCategory,
  type WebPhotoCandidate,
} from "@/lib/person-photo-shared";
import styles from "./PersonPhotoGallery.module.css";

type CollectorMode = "search" | "url" | "upload";
type PhotoSort = "latest" | "taken";

/** 서버 메모리를 아끼려고 나눠 보내는 장수 (서버는 한 번에 20장까지 받는다) */
const SAVE_BATCH_SIZE = 5;
const SEARCH_PAGE_SIZE = 30;
const SEARCH_MAX_RESULTS = 300;

const QUICK_SEARCH_PRESETS: { label: string; suffix: string; category: PhotoCategory }[] = [
  { label: "고화질", suffix: "고화질", category: "other" },
  { label: "직찍", suffix: "직찍 고화질", category: "fancam" },
  { label: "화보", suffix: "화보", category: "editorial" },
  { label: "공항", suffix: "공항 패션", category: "airport" },
  { label: "컨셉포토", suffix: "컨셉포토", category: "concept" },
  { label: "인스타", suffix: "인스타그램", category: "sns" },
];

interface PersonPhotoGalleryProps {
  personId: string;
  personName: string;
  photos: PersonPhotoItem[];
  currentUserId: string | null;
  isAdminUser: boolean;
  naverConfigured: boolean;
  onPhotosChange: Dispatch<SetStateAction<PersonPhotoItem[]>>;
}

export default function PersonPhotoGallery({
  personId,
  personName,
  photos,
  currentUserId,
  isAdminUser,
  naverConfigured,
  onPhotosChange,
}: PersonPhotoGalleryProps) {
  const router = useRouter();
  const toast = useToast();
  const canAdd = Boolean(currentUserId);

  const [categoryFilter, setCategoryFilter] = useState<PhotoCategory | "all">("all");
  const [sortBy, setSortBy] = useState<PhotoSort>("latest");

  // 저장된 사진이 0장이면 로그인 사용자에게 수집 패널을 바로 열어 둔다 (안 C)
  const [collectorOpen, setCollectorOpen] = useState(() => canAdd && photos.length === 0);
  const [collectorMode, setCollectorMode] = useState<CollectorMode>(() => (naverConfigured ? "search" : "url"));
  const [targetCategory, setTargetCategory] = useState<PhotoCategory>("fancam");

  // ── 웹 검색 상태 (네이버 이미지 API) ──
  const [searchQuery, setSearchQuery] = useState(personName);
  const [searchSort, setSearchSort] = useState<"sim" | "date">("sim");
  const [searchFilter, setSearchFilter] = useState<"large" | "all">("large");
  const [searchResults, setSearchResults] = useState<WebPhotoCandidate[]>([]);
  const [searchStart, setSearchStart] = useState(1);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchConfigured, setSearchConfigured] = useState(naverConfigured);
  const [savingUrls, setSavingUrls] = useState<Set<string>>(() => new Set());
  const [hiddenBroken, setHiddenBroken] = useState<Set<string>>(() => new Set());
  /** 지금 보이는 결과의 검색 조건. "더 보기"는 입력 칸이 아니라 이 조건으로 이어 받는다 */
  const [searched, setSearched] = useState<{ query: string; sort: "sim" | "date"; filter: "large" | "all" } | null>(null);
  const searchSeqRef = useRef(0);
  const lastSearchKeyRef = useRef("");

  // ── URL 추출 상태 ──
  const [extractUrl, setExtractUrl] = useState("");
  const [extractLoading, setExtractLoading] = useState(false);
  const [extractError, setExtractError] = useState("");
  const [extractedItems, setExtractedItems] = useState<WebPhotoCandidate[]>([]);
  const [selectedExtractUrls, setSelectedExtractUrls] = useState<Set<string>>(() => new Set());
  const [savingExtract, setSavingExtract] = useState(false);

  // ── 파일 업로드 상태 ──
  const [uploadCaption, setUploadCaption] = useState("");
  const [uploadTakenAt, setUploadTakenAt] = useState("");
  const [uploading, setUploading] = useState(false);

  // ── 라이트박스 상태 ──
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editCategory, setEditCategory] = useState<PhotoCategory>("other");
  const [editCaption, setEditCaption] = useState("");
  const [editTakenAt, setEditTakenAt] = useState("");
  const [mutating, setMutating] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);

  const savedSourceUrls = useMemo(() => {
    const set = new Set<string>();
    for (const p of photos) {
      if (p.sourceUrl) set.add(p.sourceUrl);
    }
    return set;
  }, [photos]);

  const categoryCounts = useMemo(() => {
    const map = new Map<PhotoCategory, number>();
    for (const p of photos) {
      map.set(p.category, (map.get(p.category) ?? 0) + 1);
    }
    return map;
  }, [photos]);

  const filteredPhotos = useMemo(() => {
    const list = categoryFilter === "all" ? photos : photos.filter(p => p.category === categoryFilter);
    return [...list].sort((a, b) => {
      if (sortBy === "taken") {
        const ad = a.takenAt ?? a.createdAt.slice(0, 10);
        const bd = b.takenAt ?? b.createdAt.slice(0, 10);
        return bd.localeCompare(ad) || b.createdAt.localeCompare(a.createdAt);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [photos, categoryFilter, sortBy]);

  const lightboxIndex = useMemo(
    () => (lightboxId ? filteredPhotos.findIndex(p => p.id === lightboxId) : -1),
    [filteredPhotos, lightboxId],
  );
  const activePhoto = lightboxIndex >= 0 ? filteredPhotos[lightboxIndex] : null;
  const canEditActive = Boolean(activePhoto && (isAdminUser || (currentUserId && activePhoto.userId === currentUserId)));

  const lightboxOpen = Boolean(activePhoto);

  const showPhoto = (photo: PersonPhotoItem) => {
    setLightboxId(photo.id);
    setEditing(false);
    setEditCategory(photo.category);
    setEditCaption(photo.caption);
    setEditTakenAt(photo.takenAt ?? "");
  };

  const openLightbox = (photo: PersonPhotoItem) => {
    // 뒤로 가기를 누르면 페이지를 떠나지 않고 크게 보기만 닫히게 한다
    window.history.pushState({ photoLightbox: true }, "");
    showPhoto(photo);
  };

  const closeLightbox = useCallback(() => {
    setLightboxId(null);
    if (window.history.state?.photoLightbox) window.history.back();
  }, []);

  const stepLightbox = useCallback((delta: -1 | 1) => {
    if (filteredPhotos.length <= 1 || lightboxIndex < 0) return;
    const nextIdx = (lightboxIndex + delta + filteredPhotos.length) % filteredPhotos.length;
    showPhoto(filteredPhotos[nextIdx]);
  }, [filteredPhotos, lightboxIndex]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        // 초점이 뒤쪽 페이지로 빠져나가지 않게 창 안에서 돌린다
        const items = lightboxRef.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input, select");
        if (!items?.length) return;
        const edge = e.shiftKey ? items[0] : items[items.length - 1];
        const outside = !lightboxRef.current!.contains(document.activeElement) || document.activeElement === lightboxRef.current;
        if (outside || document.activeElement === edge) {
          e.preventDefault();
          (e.shiftKey ? items[items.length - 1] : items[0]).focus();
        }
        return;
      }
      if (editing && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) return;
      if (e.key === "Escape") closeLightbox();
      else if (e.key === "ArrowLeft") stepLightbox(-1);
      else if (e.key === "ArrowRight") stepLightbox(1);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, editing, stepLightbox, closeLightbox]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    // 이 앱은 html에 overflow-x가 걸려 있어 body를 잠가도 화면이 움직인다
    const page = document.documentElement;
    const prevOverflow = page.style.overflowY;
    page.style.overflowY = "hidden";
    lightboxRef.current?.focus();
    const onBack = () => setLightboxId(null);
    window.addEventListener("popstate", onBack);
    return () => {
      window.removeEventListener("popstate", onBack);
      page.style.overflowY = prevOverflow;
      opener?.focus({ preventScroll: true });
    };
  }, [lightboxOpen]);

  // ── 네이버 웹 이미지 검색 (사용자가 직접 검색 버튼·칩을 눌렀을 때만 호출해 API 할당량을 아낀다) ──
  const runWebSearch = useCallback(async (q: string, start = 1, append = false, sort = searchSort, filter = searchFilter) => {
    if (!canAdd) return;
    const trimmed = q.trim();
    if (!trimmed) return;
    const requestKey = `${trimmed.toLowerCase()}|${start}|${sort}|${filter}`;
    if (!append && lastSearchKeyRef.current === requestKey && searchResults.length > 0) return;
    const seq = ++searchSeqRef.current;
    setSearchLoading(true);
    setSearchError("");
    try {
      const params = new URLSearchParams({ q: trimmed, start: String(start), sort, filter });
      const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos/search?${params.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      // 기다리는 사이 다른 검색을 눌렀으면 늦게 온 답은 버린다
      if (seq !== searchSeqRef.current) return;
      if (!res.ok || !data) {
        setSearchError(data?.error || "웹 이미지 검색에 실패했습니다.");
        return;
      }
      lastSearchKeyRef.current = requestKey;
      setSearched({ query: trimmed, sort, filter });
      setSearchConfigured(Boolean(data.configured));
      setSearchTotal(Number(data.total ?? 0));
      setSearchStart(start);
      const nextItems: WebPhotoCandidate[] = Array.isArray(data.items) ? data.items : [];
      setSearchResults(prev => (append ? [...prev, ...nextItems.filter(n => !prev.some(p => p.imageUrl === n.imageUrl))] : nextItems));
    } catch {
      if (seq === searchSeqRef.current) setSearchError("네트워크 오류로 검색하지 못했습니다.");
    } finally {
      if (seq === searchSeqRef.current) setSearchLoading(false);
    }
  }, [canAdd, personId, searchFilter, searchResults.length, searchSort]);

  const saveSingleCandidate = async (item: WebPhotoCandidate) => {
    if (savingUrls.has(item.imageUrl)) return;
    setSavingUrls(prev => new Set(prev).add(item.imageUrl));
    try {
      const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageUrl: item.imageUrl,
          sourcePageUrl: item.sourcePageUrl ?? null,
          category: targetCategory,
          caption: item.title,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        toast(data?.error || "사진을 저장하지 못했습니다.", "error");
        return;
      }
      if (data.duplicate) {
        toast("이미 사진첩에 저장된 사진입니다.", "info");
      } else if (data.photo) {
        onPhotosChange(prev => [data.photo as PersonPhotoItem, ...prev.filter(p => p.id !== data.photo.id)]);
        toast("내 사진첩에 저장했습니다.", "success");
      }
      setSearchResults(prev => prev.map(c => (c.imageUrl === item.imageUrl ? { ...c, alreadySaved: true } : c)));
    } catch {
      toast("사진 저장 중 연결 오류가 발생했습니다.", "error");
    } finally {
      setSavingUrls(prev => {
        const next = new Set(prev);
        next.delete(item.imageUrl);
        return next;
      });
    }
  };

  /** 여러 장을 나눠 저장하고 결과를 알린다. 저장하지 못한 것을 돌려준다 */
  const saveInBatches = async <T,>(items: T[], toRequest: (batch: T[]) => RequestInit): Promise<T[]> => {
    let addedCount = 0;
    let duplicates = 0;
    let reason: string | undefined;
    const failed: T[] = [];
    for (let i = 0; i < items.length; i += SAVE_BATCH_SIZE) {
      const batch = items.slice(i, i + SAVE_BATCH_SIZE);
      const data = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos`, { method: "POST", ...toRequest(batch) })
        .then(res => res.json())
        .catch(() => ({ error: "서버에 연결하지 못했습니다." }));
      const added: PersonPhotoItem[] = data.photos ?? [];
      if (added.length) onPhotosChange(prev => [...added, ...prev.filter(p => !added.some(a => a.id === p.id))]);
      addedCount += added.length;
      duplicates += data.duplicateCount ?? 0;
      reason ??= data.error ?? data.errors?.[0];
      // 순번이 없으면 요청 자체가 거절된 것이라 묶음 전체가 실패다
      failed.push(...(data.failedIndexes ? data.failedIndexes.map((index: number) => batch[index]) : batch));
    }
    const { text, type } = photoSaveMessage({ added: addedCount, duplicates, failed: failed.length, reason });
    toast(text, type);
    return failed;
  };

  // ── 외부 URL에서 이미지 추출 & 일괄 저장 ──
  const handleExtract = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = extractUrl.trim();
    if (!raw) return;
    setExtractLoading(true);
    setExtractError("");
    setExtractedItems([]);
    setSelectedExtractUrls(new Set());
    try {
      const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos/extract`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: raw }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setExtractError(data?.error || "링크에서 사진을 불러오지 못했습니다.");
        return;
      }
      const items: WebPhotoCandidate[] = Array.isArray(data.items) ? data.items : [];
      if (!items.length) {
        setExtractError("해당 링크에서 가져올 수 있는 고화질 사진을 찾지 못했습니다.");
        return;
      }
      setExtractedItems(items);
      // 직접 이미지 링크이거나 1장뿐이면 자동 선택
      if (data.kind === "image" || items.length === 1) {
        setSelectedExtractUrls(new Set(items.filter(i => !i.alreadySaved).map(i => i.imageUrl)));
      }
    } catch {
      setExtractError("링크 확인 중 연결 오류가 발생했습니다.");
    } finally {
      setExtractLoading(false);
    }
  };

  const toggleExtractSelection = (url: string) => {
    setSelectedExtractUrls(prev => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const saveSelectedExtracted = async () => {
    const targets = extractedItems.filter(i => selectedExtractUrls.has(i.imageUrl));
    if (!targets.length || savingExtract) return;
    setSavingExtract(true);
    const failed = await saveInBatches(targets, batch => ({
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: batch.map(item => ({
          imageUrl: item.imageUrl,
          sourcePageUrl: item.sourcePageUrl ?? null,
          category: targetCategory,
          caption: item.title,
        })),
      }),
    }));
    setExtractedItems(prev => prev.map(item => (targets.includes(item) && !failed.includes(item) ? { ...item, alreadySaved: true } : item)));
    setSelectedExtractUrls(new Set(failed.map(item => item.imageUrl)));
    setSavingExtract(false);
  };

  // ── 기기에서 다중 파일 업로드 ──
  const handleFileUpload = async (files: FileList | null) => {
    if (!files?.length || uploading) return;
    setUploading(true);
    const all = Array.from(files);
    const failed = await saveInBatches(all, batch => {
      const form = new FormData();
      form.append("category", targetCategory);
      if (uploadCaption.trim()) form.append("caption", uploadCaption.trim());
      if (uploadTakenAt) form.append("takenAt", uploadTakenAt);
      for (const file of batch) form.append("files", file);
      return { body: form };
    });
    if (failed.length < all.length) {
      setUploadCaption("");
      setUploadTakenAt("");
    }
    setUploading(false);
  };

  // ── 라이트박스 수정·삭제·대표 프로필 지정 ──
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePhoto || mutating) return;
    setMutating(true);
    try {
      const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos/${encodeURIComponent(activePhoto.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: editCategory,
          caption: editCaption,
          takenAt: editTakenAt || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.photo) {
        toast(data?.error || "사진 정보를 수정하지 못했습니다.", "error");
        return;
      }
      onPhotosChange(prev => prev.map(p => (p.id === activePhoto.id ? data.photo as PersonPhotoItem : p)));
      setEditing(false);
      // 카테고리를 바꿔 지금 보던 목록에서 빠지면 보여 줄 사진이 없으므로 닫는다
      if (categoryFilter !== "all" && data.photo.category !== categoryFilter) closeLightbox();
      toast("사진 정보를 저장했습니다.", "success");
    } catch {
      toast("수정 중 오류가 발생했습니다.", "error");
    } finally {
      setMutating(false);
    }
  };

  const handleDeletePhoto = async () => {
    if (!activePhoto || mutating) return;
    if (!window.confirm("이 사진을 사진첩에서 삭제할까요?")) return;
    setMutating(true);
    try {
      const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos/${encodeURIComponent(activePhoto.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast(data?.error || "사진을 삭제하지 못했습니다.", "error");
        return;
      }
      const nextFiltered = filteredPhotos.filter(p => p.id !== activePhoto.id);
      onPhotosChange(prev => prev.filter(p => p.id !== activePhoto.id));
      if (nextFiltered.length > 0) {
        const nextItem = nextFiltered[Math.min(lightboxIndex, nextFiltered.length - 1)];
        showPhoto(nextItem);
      } else {
        closeLightbox();
      }
      toast("사진을 삭제했습니다.", "success");
    } catch {
      toast("삭제 중 오류가 발생했습니다.", "error");
    } finally {
      setMutating(false);
    }
  };

  const handleSetProfilePhoto = async () => {
    if (!activePhoto || !isAdminUser || mutating) return;
    setMutating(true);
    try {
      const res = await fetch(`/api/persons/${encodeURIComponent(personId)}/photos/${encodeURIComponent(activePhoto.id)}/profile`, {
        method: "POST",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast(data?.error || "대표 프로필 사진을 변경하지 못했습니다.", "error");
        return;
      }
      toast(`${personName}의 대표 프로필 사진으로 지정했습니다.`, "success");
      router.refresh();
    } catch {
      toast("대표 사진 변경 중 오류가 발생했습니다.", "error");
    } finally {
      setMutating(false);
    }
  };

  const visibleSearchResults = searchResults.filter(item => !hiddenBroken.has(item.imageUrl));

  return (
    <div className={styles.wrap}>
      <div className={styles.bar}>
        <div className={styles.categories} role="group" aria-label="사진 카테고리 필터">
          <button
            type="button"
            className={styles.catBtn}
            aria-pressed={categoryFilter === "all"}
            onClick={() => setCategoryFilter("all")}
          >
            <span>전체</span>
            <span className={styles.catCount}>{photos.length}</span>
          </button>
          {PHOTO_CATEGORIES.map(cat => {
            const count = categoryCounts.get(cat.id) ?? 0;
            if (count === 0 && categoryFilter !== cat.id) return null;
            return (
              <button
                key={cat.id}
                type="button"
                className={styles.catBtn}
                aria-pressed={categoryFilter === cat.id}
                onClick={() => setCategoryFilter(prev => (prev === cat.id ? "all" : cat.id))}
              >
                <span>{cat.label}</span>
                <span className={styles.catCount}>{count}</span>
              </button>
            );
          })}
        </div>

        <div className={styles.barRight}>
          {photos.length > 1 && (
            <div className={styles.sortGroup} role="group" aria-label="사진 정렬">
              <button
                type="button"
                className={styles.sortBtn}
                aria-pressed={sortBy === "latest"}
                onClick={() => setSortBy("latest")}
              >
                최신 추가순
              </button>
              <button
                type="button"
                className={styles.sortBtn}
                aria-pressed={sortBy === "taken"}
                onClick={() => setSortBy("taken")}
              >
                촬영일순
              </button>
            </div>
          )}

          {canAdd && (
            <button
              type="button"
              className={`btn btn-sm ${collectorOpen ? "btn-secondary" : "btn-primary"}`}
              aria-expanded={collectorOpen}
              onClick={() => setCollectorOpen(v => !v)}
            >
              <Icon name={collectorOpen ? "x" : "plus"} size={15} />
              {collectorOpen ? "추가 창 닫기" : "사진 찾기 · 추가"}
            </button>
          )}
        </div>
      </div>

      {canAdd && collectorOpen && (
        <section className={styles.collector} aria-label="외부 사진 찾기 및 추가">
          <div className={styles.collectorHead}>
            <div className={styles.modeTabs} role="tablist" aria-label="사진 가져오기 방식">
              <button
                type="button"
                role="tab"
                aria-selected={collectorMode === "search"}
                className={styles.modeTab}
                onClick={() => setCollectorMode("search")}
              >
                <Icon name="search" size={14} />
                웹에서 찾기
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={collectorMode === "url"}
                className={styles.modeTab}
                onClick={() => setCollectorMode("url")}
              >
                <Icon name="link" size={14} />
                URL로 가져오기
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={collectorMode === "upload"}
                className={styles.modeTab}
                onClick={() => setCollectorMode("upload")}
              >
                <Icon name="camera" size={14} />
                파일 올리기
              </button>
            </div>

            <label className={styles.categoryPicker}>
              <span>저장 카테고리</span>
              <select
                value={targetCategory}
                onChange={e => setTargetCategory(e.target.value as PhotoCategory)}
              >
                {PHOTO_CATEGORIES.map(cat => (
                  <option key={cat.id} value={cat.id}>{cat.label}</option>
                ))}
              </select>
            </label>
          </div>

          {collectorMode === "search" && (
            <>
              {!searchConfigured ? (
                <div className={styles.configNotice}>
                  <p>
                    네이버 이미지 검색을 쓰려면 서버 환경 변수에 <code>NAVER_CLIENT_ID</code>와 <code>NAVER_CLIENT_SECRET</code>을 넣어 주세요.
                    (무료 하루 25,000회 · <code>docker-compose.yml</code> 또는 <code>.env</code>)
                  </p>
                  <div className={styles.configActions}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setCollectorMode("url")}>
                      <Icon name="link" size={14} />
                      URL로 바로 가져오기
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCollectorMode("upload")}>
                      <Icon name="camera" size={14} />
                      기기에서 사진 올리기
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <form
                    className={styles.searchForm}
                    onSubmit={e => {
                      e.preventDefault();
                      void runWebSearch(searchQuery, 1, false);
                    }}
                  >
                    <input
                      type="search"
                      className={`input-field ${styles.searchInput}`}
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder={`${personName} 고화질 직찍`}
                      aria-label="웹 이미지 검색어"
                    />
                    <button type="submit" className="btn btn-primary btn-sm" disabled={searchLoading}>
                      <Icon name="search" size={14} />
                      {searchLoading ? "검색 중…" : "검색"}
                    </button>
                  </form>

                  <div className={styles.quickRow}>
                    <div className={styles.quickChips}>
                      {QUICK_SEARCH_PRESETS.map(preset => (
                        <button
                          key={preset.label}
                          type="button"
                          className={styles.quickChip}
                          onClick={() => {
                            const nextQuery = `${personName} ${preset.suffix}`;
                            setSearchQuery(nextQuery);
                            setTargetCategory(preset.category);
                            void runWebSearch(nextQuery, 1, false);
                          }}
                        >
                          #{preset.label}
                        </button>
                      ))}
                    </div>

                    <div className={styles.searchOptions}>
                      <select
                        aria-label="검색 정렬"
                        value={searchSort}
                        onChange={e => {
                          const next = e.target.value as "sim" | "date";
                          setSearchSort(next);
                          if (lastSearchKeyRef.current) void runWebSearch(searchQuery, 1, false, next, searchFilter);
                        }}
                      >
                        <option value="sim">정확도순</option>
                        <option value="date">최신순</option>
                      </select>
                      <select
                        aria-label="이미지 크기"
                        value={searchFilter}
                        onChange={e => {
                          const next = e.target.value as "large" | "all";
                          setSearchFilter(next);
                          if (lastSearchKeyRef.current) void runWebSearch(searchQuery, 1, false, searchSort, next);
                        }}
                      >
                        <option value="large">큰 사진 우선</option>
                        <option value="all">전체 크기</option>
                      </select>
                    </div>
                  </div>

                  {searchError && <p className={styles.errorText} role="alert">{searchError}</p>}

                  {searched && !searchLoading && !searchError && visibleSearchResults.length === 0 && (
                    <p className={styles.noResult} role="status">
                      {searchResults.length === 0
                        ? `'${searched.query}' 검색 결과가 없습니다. 검색어를 줄이거나 "전체 크기"로 바꿔 보세요.`
                        : "찾은 사진이 모두 원본 사이트에서 열리지 않습니다. 다른 검색어로 찾아 보세요."}
                    </p>
                  )}

                  {visibleSearchResults.length > 0 && (
                    <>
                      <div className={styles.candidateMasonry}>
                        {visibleSearchResults.map(item => {
                          const alreadySaved = Boolean(item.alreadySaved || savedSourceUrls.has(item.imageUrl));
                          const saving = savingUrls.has(item.imageUrl);
                          return (
                            <div key={item.imageUrl} className={styles.candidateCard}>
                              <div
                                className={styles.candidateThumbWrap}
                                onClick={() => !alreadySaved && void saveSingleCandidate(item)}
                                title={alreadySaved ? "이미 저장됨" : "클릭해서 내 사진첩에 담기"}
                              >
                                <img
                                  src={personPhotoProxySrc(personId, item.thumbnailUrl, null, 480)}
                                  alt={item.title}
                                  loading="lazy"
                                  className={styles.candidateThumb}
                                  onError={() => setHiddenBroken(prev => new Set(prev).add(item.imageUrl))}
                                />
                                {item.width && item.height && (
                                  <span className={styles.candidateRes}>{item.width}×{item.height}</span>
                                )}
                              </div>
                              <div className={styles.candidateFoot}>
                                <span className={styles.candidateTitle} title={item.title}>{item.title}</span>
                                <button
                                  type="button"
                                  className={`btn btn-sm ${alreadySaved ? "btn-ghost" : "btn-primary"}`}
                                  disabled={alreadySaved || saving}
                                  onClick={() => void saveSingleCandidate(item)}
                                >
                                  {alreadySaved ? "저장됨" : saving ? "저장…" : "+ 담기"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {searched && searchStart + SEARCH_PAGE_SIZE <= Math.min(searchTotal, SEARCH_MAX_RESULTS) && (
                        <div className={styles.loadMoreWrap}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={searchLoading}
                            onClick={() => void runWebSearch(searched.query, searchStart + SEARCH_PAGE_SIZE, true, searched.sort, searched.filter)}
                          >
                            {searchLoading ? "불러오는 중…" : "더 보기"}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </>
          )}

          {collectorMode === "url" && (
            <>
              <form className={styles.searchForm} onSubmit={handleExtract}>
                <input
                  type="url"
                  className={`input-field ${styles.searchInput}`}
                  value={extractUrl}
                  onChange={e => setExtractUrl(e.target.value)}
                  placeholder="이미지 주소(X pbs.twimg.com 등) 또는 기사·팬페이지 URL 붙여넣기"
                  aria-label="가져올 사진 또는 웹페이지 주소"
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={extractLoading}>
                  <Icon name="download" size={14} />
                  {extractLoading ? "분석 중…" : "사진 불러오기"}
                </button>
              </form>

              {extractError && <p className={styles.errorText} role="alert">{extractError}</p>}

              {extractedItems.length > 0 && (
                <>
                  <div className={styles.extractBar}>
                    <span className={styles.candidateTitle}>
                      {extractedItems.length}장 찾음 · {selectedExtractUrls.size}장 선택됨
                    </span>
                    <div className={styles.configActions}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const unsaved = extractedItems.filter(i => !i.alreadySaved && !savedSourceUrls.has(i.imageUrl));
                          if (selectedExtractUrls.size === unsaved.length) setSelectedExtractUrls(new Set());
                          else setSelectedExtractUrls(new Set(unsaved.map(i => i.imageUrl)));
                        }}
                      >
                        전체 선택/해제
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={selectedExtractUrls.size === 0 || savingExtract}
                        onClick={() => void saveSelectedExtracted()}
                      >
                        {savingExtract ? "저장 중…" : `선택한 ${selectedExtractUrls.size}장 저장`}
                      </button>
                    </div>
                  </div>

                  <div className={styles.candidateMasonry}>
                    {extractedItems.map(item => {
                      const alreadySaved = Boolean(item.alreadySaved || savedSourceUrls.has(item.imageUrl));
                      const selected = selectedExtractUrls.has(item.imageUrl);
                      return (
                        <div
                          key={item.imageUrl}
                          className={`${styles.candidateCard}${selected ? ` ${styles.isSelected}` : ""}`}
                        >
                          <div
                            className={styles.candidateThumbWrap}
                            onClick={() => !alreadySaved && toggleExtractSelection(item.imageUrl)}
                          >
                            <img
                              src={personPhotoProxySrc(personId, item.imageUrl, item.sourcePageUrl, 480)}
                              alt={item.title}
                              loading="lazy"
                              className={styles.candidateThumb}
                            />
                            <span className={styles.candidateCheck} aria-hidden="true">
                              {(selected || alreadySaved) && <Icon name="check" size={14} />}
                            </span>
                          </div>
                          <div className={styles.candidateFoot}>
                            <span className={styles.candidateTitle} title={item.title}>{item.title}</span>
                            <button
                              type="button"
                              className={`btn btn-sm ${alreadySaved ? "btn-ghost" : selected ? "btn-primary" : "btn-secondary"}`}
                              disabled={alreadySaved}
                              onClick={() => toggleExtractSelection(item.imageUrl)}
                            >
                              {alreadySaved ? "저장됨" : selected ? "선택됨" : "선택"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}

          {collectorMode === "upload" && (
            <div className={styles.uploadBox}>
              <div className={styles.uploadRow}>
                <input
                  type="text"
                  className="input-field"
                  value={uploadCaption}
                  onChange={e => setUploadCaption(e.target.value)}
                  placeholder="메모/설명 (비워두면 파일 이름 사용)"
                  maxLength={200}
                />
                <input
                  type="date"
                  className="input-field"
                  value={uploadTakenAt}
                  onChange={e => setUploadTakenAt(e.target.value)}
                  aria-label="촬영일"
                />
              </div>
              <label className={styles.uploadDrop}>
                <Icon name="camera" size={24} />
                <strong>{uploading ? "사진을 올리는 중…" : "클릭해서 사진 선택 (여러 장 가능 · JPG/PNG/WebP/GIF)"}</strong>
                <span>장당 최대 15MB · 중복 사진은 자동으로 건너뜁니다</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  disabled={uploading}
                  onChange={e => {
                    void handleFileUpload(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          )}
        </section>
      )}

      {filteredPhotos.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="image" size={28} /></div>
          <p className="empty-state-title">
            {photos.length === 0 ? `아직 저장된 ${personName} 사진이 없습니다` : "선택한 카테고리에 사진이 없습니다"}
          </p>
          {photos.length > 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCategoryFilter("all")}>
              전체 사진 보기
            </button>
          ) : canAdd && !collectorOpen ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCollectorOpen(true)}>
              <Icon name="plus" size={15} />
              웹에서 사진 찾아 담기
            </button>
          ) : null}
        </div>
      ) : (
        <div className={styles.masonry}>
          {filteredPhotos.map(photo => (
            <button
              key={photo.id}
              type="button"
              className={styles.photoCard}
              onClick={() => openLightbox(photo)}
            >
              <img
                src={photo.thumbSrc}
                alt={photo.caption || `${personName} 사진`}
                loading="lazy"
                className={styles.photoImg}
                style={photo.width && photo.height ? { aspectRatio: `${photo.width} / ${photo.height}` } : undefined}
              />
              <div className={styles.photoMeta}>
                <span className={styles.photoBadge}>{photoCategoryLabel(photo.category)}</span>
                {photo.takenAt && <span>{photo.takenAt}</span>}
                {photo.caption && <span className={styles.photoCaption}>{photo.caption}</span>}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* 페이지 등장 애니메이션이 남긴 transform 안에서는 fixed가 화면에 맞지 않아 body에 붙인다 */}
      {activePhoto && createPortal(
        <div
          ref={lightboxRef}
          tabIndex={-1}
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`${personName} 사진 크게 보기`}
          onClick={e => {
            if (e.target === e.currentTarget) closeLightbox();
          }}
        >
          <div className={styles.lightboxTop}>
            <span className={styles.lightboxCounter}>
              {lightboxIndex + 1} / {filteredPhotos.length}
            </span>
            <div className={styles.lightboxActions}>
              <a
                className={styles.lbBtn}
                href={`${activePhoto.src}?download=1`}
                download
              >
                <Icon name="download" size={15} />
                원본 저장
              </a>
              {(activePhoto.sourcePageUrl || activePhoto.sourceUrl) && (
                <a
                  className={styles.lbBtn}
                  href={activePhoto.sourcePageUrl || activePhoto.sourceUrl || "#"}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Icon name="externalLink" size={15} />
                  출처
                </a>
              )}
              {isAdminUser && (
                <button
                  type="button"
                  className={styles.lbBtn}
                  disabled={mutating}
                  onClick={() => void handleSetProfilePhoto()}
                >
                  <Icon name="user" size={15} />
                  대표 프로필로
                </button>
              )}
              {canEditActive && (
                <button
                  type="button"
                  className={styles.lbBtn}
                  disabled={mutating}
                  onClick={() => setEditing(v => !v)}
                >
                  <Icon name="pencil" size={15} />
                  {editing ? "수정 닫기" : "정보 수정"}
                </button>
              )}
              {canEditActive && (
                <button
                  type="button"
                  className={`${styles.lbBtn} ${styles.lbBtnDanger}`}
                  disabled={mutating}
                  onClick={() => void handleDeletePhoto()}
                >
                  <Icon name="trash" size={15} />
                  삭제
                </button>
              )}
              <button
                type="button"
                className={styles.lbBtn}
                onClick={closeLightbox}
                title="닫기 (Esc)"
                aria-label="닫기"
              >
                <Icon name="x" size={16} />
              </button>
            </div>
          </div>

          <div
            className={styles.lightboxStage}
            onClick={e => {
              if (e.target === e.currentTarget) closeLightbox();
            }}
            onTouchStart={e => {
              // 두 손가락 확대 중이거나 확대한 채 옮겨 볼 때는 사진을 넘기지 않는다
              const zoomed = (window.visualViewport?.scale ?? 1) > 1.05;
              touchStartRef.current = e.touches.length === 1 && !zoomed ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
            }}
            onTouchEnd={e => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              if (!start) return;
              const dx = e.changedTouches[0].clientX - start.x;
              const dy = e.changedTouches[0].clientY - start.y;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) stepLightbox(dx > 0 ? -1 : 1);
            }}
          >
            {filteredPhotos.length > 1 && (
              <button
                type="button"
                className={`${styles.lbNav} ${styles.lbPrev}`}
                onClick={() => stepLightbox(-1)}
                title="이전 사진 (←)"
                aria-label="이전 사진"
              >
                <Icon name="chevronLeft" size={22} />
              </button>
            )}
            <img
              src={activePhoto.src}
              alt={activePhoto.caption || `${personName} 사진`}
              className={styles.lightboxImg}
            />
            {filteredPhotos.length > 1 && (
              <button
                type="button"
                className={`${styles.lbNav} ${styles.lbNext}`}
                onClick={() => stepLightbox(1)}
                title="다음 사진 (→)"
                aria-label="다음 사진"
              >
                <Icon name="chevronRight" size={22} />
              </button>
            )}
          </div>

          <div className={styles.lightboxBottom}>
            {editing && canEditActive ? (
              <form className={styles.lightboxEditForm} onSubmit={handleSaveEdit}>
                <select
                  value={editCategory}
                  onChange={e => setEditCategory(e.target.value as PhotoCategory)}
                  aria-label="카테고리"
                >
                  {PHOTO_CATEGORIES.map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.label}</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={editTakenAt}
                  onChange={e => setEditTakenAt(e.target.value)}
                  aria-label="촬영일"
                />
                <input
                  type="text"
                  className={styles.lightboxEditCaption}
                  value={editCaption}
                  onChange={e => setEditCaption(e.target.value)}
                  placeholder="메모/설명"
                  maxLength={200}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={mutating}>
                  저장
                </button>
              </form>
            ) : (
              <div className={styles.lightboxInfo}>
                <span className={styles.photoBadge}>{photoCategoryLabel(activePhoto.category)}</span>
                {activePhoto.takenAt && <span>촬영일 {activePhoto.takenAt}</span>}
                {activePhoto.width && activePhoto.height && <span>{activePhoto.width}×{activePhoto.height}</span>}
                {activePhoto.fileSize > 0 && <span>{formatFileSize(activePhoto.fileSize)}</span>}
                {activePhoto.caption && <strong>{activePhoto.caption}</strong>}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
