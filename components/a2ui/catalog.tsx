"use client";

import { Fragment, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createComponentImplementation, useA2uiSurface } from "@a2ui/react";
import { Catalog, V09_SPEC_FUNCTIONS, type FunctionImplementation } from "@a2ui/web_core/v0_9";
import type { ReactCatalogComponent } from "@a2ui/react";
import Icon from "@/components/Icon";
import MediaCard from "@/components/MediaCard";
import { displayTitle, formatDuration } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import type { LibraryFilter } from "@/lib/media-filter";
import {
  CURATOR_CATALOG_ID,
  CuratorLayoutApi,
  FilterChipBarApi,
  KpiStripApi,
  LookbookBundleListApi,
  MediaCardGridApi,
  PlaylistDraftCardApi,
  QuickActionRowApi,
  SummaryBannerApi,
  type CuratorFilterChip,
  type CuratorKpiItem,
  type CuratorLookbookEntry,
  type CuratorMediaItem,
  type CuratorPlaylistState,
  type CuratorQuickActions,
  type CuratorSummaryData,
} from "@/lib/a2ui/schema";
import styles from "./catalog.module.css";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const CuratorLayout = createComponentImplementation(CuratorLayoutApi, ({ props, buildChild }) => {
  const children = Array.isArray(props.children) ? props.children : [];
  return (
    <div className={styles.surface}>
      {children.map((child, idx) => {
        if (typeof child === "string") {
          return <Fragment key={child}>{buildChild(child)}</Fragment>;
        }
        if (isRecord(child) && typeof child.id === "string") {
          const basePath = typeof child.basePath === "string" ? child.basePath : undefined;
          return <Fragment key={`${child.id}-${idx}`}>{buildChild(child.id, basePath)}</Fragment>;
        }
        return null;
      })}
    </div>
  );
});

const SummaryBanner = createComponentImplementation(SummaryBannerApi, ({ props }) => {
  const data = isRecord(props.data) ? (props.data as unknown as CuratorSummaryData) : null;
  if (!data) return null;

  return (
    <section className={styles.summaryCard} aria-label="AI 해석 요약">
      <div className={styles.summaryHead}>
        <div className={styles.summaryBadges}>
          <span className={styles.engineBadge} data-engine={data.engine}>
            <Icon name="sparkles" size={13} />
            {data.engine === "gemini" ? "Gemini 해석" : "로컬 규칙 분석"}
          </span>
          <span className={styles.totalBadge}>결과 {Number(data.total ?? 0).toLocaleString()}건</span>
        </div>
        {data.prompt && <p className={styles.promptQuote}>“{data.prompt}”</p>}
      </div>
      <p className={styles.summaryText}>{data.summary}</p>
      {Array.isArray(data.activeLabels) && data.activeLabels.length > 0 && (
        <div className={styles.labelRow} aria-label="적용된 조건">
          {data.activeLabels.map(label => (
            <span key={label} className={styles.activeTag}>
              {label}
            </span>
          ))}
        </div>
      )}
    </section>
  );
});

const KpiStrip = createComponentImplementation(KpiStripApi, ({ props }) => {
  const items = Array.isArray(props.items) ? (props.items as CuratorKpiItem[]) : [];
  if (items.length === 0) return null;

  return (
    <dl className={styles.kpiStrip}>
      {items.map(item => (
        <div key={item.label} className={styles.kpiCell}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.hint && <span className={styles.kpiHint}>{item.hint}</span>}
        </div>
      ))}
    </dl>
  );
});

const FilterChipBar = createComponentImplementation(FilterChipBarApi, ({ props, context }) => {
  const surface = useA2uiSurface();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const chips = Array.isArray(props.chips) ? (props.chips as CuratorFilterChip[]) : [];
  const currentFilter = isRecord(props.currentFilter)
    ? (props.currentFilter as unknown as LibraryFilter)
    : undefined;
  const prompt = typeof props.prompt === "string" ? props.prompt : "";
  const currentMode = props.mode === "lookbook" ? "lookbook" : "media";
  if (chips.length === 0) return null;

  const handleChipClick = async (chip: CuratorFilterChip) => {
    if (!surface || pendingId) return;
    setPendingId(chip.id);
    try {
      await surface.dispatchAction(
        {
          name: "refine_filter",
          context: {
            patch: chip.patch,
            currentFilter: currentFilter ?? {},
            prompt,
            mode: chip.mode ?? currentMode,
          },
        },
        context.componentModel.id,
      );
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className={styles.chipSection} role="group" aria-label="빠른 조건 조정">
      <span className={styles.chipGroupLabel}>조건 바로 조정</span>
      <div className={styles.chipList}>
        {chips.map(chip => (
          <button
            key={chip.id}
            type="button"
            className={styles.filterChip}
            aria-pressed={chip.active}
            disabled={Boolean(pendingId)}
            onClick={() => void handleChipClick(chip)}
          >
            {chip.label}
          </button>
        ))}
      </div>
    </div>
  );
});

const MediaCardGrid = createComponentImplementation(MediaCardGridApi, ({ props }) => {
  const items = Array.isArray(props.items) ? (props.items as CuratorMediaItem[]) : [];
  const listQuery = typeof props.listQuery === "string" ? props.listQuery : "";
  if (items.length === 0) return null;

  return (
    <section className={styles.gridSection} aria-label="큐레이션 영상 목록">
      <div className="media-grid">
        {items.map((item, idx) => (
          <MediaCard
            key={item.id}
            media={item}
            eager={idx < 4}
            borderless
            cleanTitle
            listQuery={listQuery}
          />
        ))}
      </div>
    </section>
  );
});

const LookbookBundleList = createComponentImplementation(LookbookBundleListApi, ({ props }) => {
  const entries = Array.isArray(props.entries) ? (props.entries as CuratorLookbookEntry[]) : [];
  const listQuery = typeof props.listQuery === "string" ? props.listQuery : "";
  if (entries.length === 0) return null;

  return (
    <section className={styles.lookbookList} aria-label="무대 룩북 및 관련 영상 묶음">
      {entries.map((entry, idx) => {
        const stamp = formatDuration(entry.timeSec);
        return (
          <article key={entry.outfitId} className={styles.lookbookBundle}>
            <div className={styles.lookbookPhotoCol}>
              <Link href={entry.playAtHref} className={styles.lookbookImageWrap}>
                <Image
                  src={entry.imageUrl}
                  alt={entry.media.person?.name ? `${entry.media.person.name} 무대 착장` : "무대 착장 사진"}
                  width={960}
                  height={540}
                  unoptimized
                  className={styles.lookbookImage}
                  loading={idx < 2 ? "eager" : "lazy"}
                />
                {stamp && <span className={styles.lookbookStamp}>{stamp} 장면</span>}
              </Link>

              <div className={styles.lookbookPhotoBody}>
                {entry.description && <p className={styles.lookbookDesc}>{entry.description}</p>}

                {entry.products.length > 0 && (
                  <div className={styles.productRow} aria-label="착장 제품 정보">
                    {entry.products.map(product => (
                      <span key={product.id} className={styles.productTag}>
                        {[product.brand, product.product].filter(Boolean).join(" · ") || product.category}
                      </span>
                    ))}
                  </div>
                )}

                <div className={styles.lookbookActionRow}>
                  <Link href={entry.playAtHref} className="btn btn-primary">
                    <Icon name="play" size={14} />
                    착장 장면부터 재생
                  </Link>
                  <Link href="/lookbook" className="btn btn-ghost">
                    <Icon name="image" size={14} />
                    룩북 전체
                  </Link>
                </div>
              </div>
            </div>

            <div className={styles.lookbookMediaCol}>
              <span className={styles.bundleHeading}>이 착장이 담긴 무대 영상</span>
              <MediaCard
                media={entry.media}
                eager={idx < 2}
                borderless
                cleanTitle
                listQuery={listQuery}
              />

              {entry.relatedMedia.length > 0 && (
                <div className={styles.relatedBlock}>
                  <span className={styles.bundleHeading}>함께 볼 관련 영상</span>
                  <div className={styles.relatedList}>
                    {entry.relatedMedia.map(rel => {
                      const thumb = getThumbnailSrc(rel.id, rel.thumbnailPath);
                      const dur = formatDuration(rel.durationSec);
                      return (
                        <Link key={rel.id} href={`/play/${rel.id}${listQuery}`} className={styles.relatedItem}>
                          <span className={styles.relatedThumb}>
                            {thumb ? (
                              <Image src={thumb} alt="" width={112} height={64} unoptimized className={styles.relatedThumbImg} />
                            ) : (
                              <Icon name="film" size={16} />
                            )}
                          </span>
                          <span className={styles.relatedInfo}>
                            <span className={styles.relatedTitle}>{displayTitle(rel.title)}</span>
                            <span className={styles.relatedMeta}>
                              {[rel.person?.name, dur, `${rel.viewCount.toLocaleString()}회`].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
});

const PlaylistDraftCard = createComponentImplementation(PlaylistDraftCardApi, ({ props, context }) => {
  const surface = useA2uiSurface();
  const playlist = isRecord(props.playlist) ? (props.playlist as unknown as CuratorPlaylistState) : null;
  const suggested = playlist?.suggestedName ?? "";
  const seed = `${suggested}::${playlist?.mediaIds?.length ?? 0}::${playlist?.mediaIds?.[0] ?? ""}`;
  const [draft, setDraft] = useState({ seed, value: suggested });
  const [submitting, setSubmitting] = useState(false);

  if (!playlist || playlist.mediaIds.length === 0) return null;

  const name = draft.seed === seed ? draft.value : suggested;
  const created = playlist.status === "created" && playlist.createdId;
  const needLogin = playlist.status === "login_required";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!surface || submitting || !name.trim()) return;
    setSubmitting(true);
    try {
      await surface.dispatchAction(
        {
          name: "create_playlist",
          context: {
            name: name.trim(),
            mediaIds: playlist.mediaIds,
          },
        },
        context.componentModel.id,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles.playlistCard} aria-label="재생목록으로 저장">
      <div className={styles.playlistHead}>
        <div>
          <h3 className={styles.playlistTitle}>
            <Icon name="listPlus" size={16} />
            현재 결과로 재생목록 만들기
          </h3>
          <p className={styles.playlistDesc}>
            이름을 확인한 뒤 저장 버튼을 누르면 최대 {playlist.mediaIds.length}편이 새 재생목록에 담깁니다.
          </p>
        </div>
        <span className={styles.playlistCount}>{playlist.mediaIds.length}편</span>
      </div>

      {created ? (
        <div className={styles.playlistDone}>
          <p className={styles.playlistStatusOk}>
            <Icon name="checkCircle" size={16} />
            {playlist.message ?? `"${playlist.createdName}" 저장 완료`}
          </p>
          <Link href={`/playlists/${playlist.createdId}`} className="btn btn-primary">
            <Icon name="listVideo" size={15} />
            재생목록 열기
          </Link>
        </div>
      ) : (
        <form className={styles.playlistForm} onSubmit={e => void handleSubmit(e)}>
          <label className="sr-only" htmlFor="a2ui-playlist-name">재생목록 이름</label>
          <input
            id="a2ui-playlist-name"
            type="text"
            maxLength={60}
            value={name}
            onChange={e => setDraft({ seed, value: e.target.value })}
            placeholder="재생목록 이름을 입력하세요"
            className={styles.playlistInput}
            disabled={submitting}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || !name.trim()}
          >
            <Icon name="plus" size={15} />
            {submitting ? "저장 중..." : "확인 후 재생목록 만들기"}
          </button>
        </form>
      )}

      {needLogin && (
        <div className={styles.playlistNotice} role="status">
          <span>{playlist.message ?? "로그인이 필요합니다."}</span>
          <Link href="/login?next=/assistant" className="btn btn-ghost">
            <Icon name="logIn" size={14} />
            로그인하기
          </Link>
        </div>
      )}

      {playlist.status === "error" && playlist.message && (
        <p className={styles.playlistError} role="alert">{playlist.message}</p>
      )}
    </section>
  );
});

const QuickActionRow = createComponentImplementation(QuickActionRowApi, ({ props }) => {
  const router = useRouter();
  const actions = isRecord(props.actions) ? (props.actions as unknown as CuratorQuickActions) : null;
  if (!actions) return null;

  const playRandom = () => {
    const ids = actions.randomPlayIds;
    if (!Array.isArray(ids) || ids.length === 0) return;
    const picked = ids[Math.floor(Math.random() * ids.length)];
    router.push(`/play/${picked}${actions.listQuery}`);
  };

  return (
    <div className={styles.quickRow} aria-label="바로 실행">
      {actions.firstPlayHref && (
        <Link href={actions.firstPlayHref} className="btn btn-primary">
          <Icon name="play" size={15} />
          첫 영상 바로 재생
        </Link>
      )}
      {actions.randomPlayIds.length > 1 && (
        <button type="button" className="btn btn-ghost" onClick={playRandom}>
          <Icon name="shuffle" size={15} />
          랜덤 1편 재생
        </button>
      )}
      <Link href={actions.libraryHref} className="btn btn-ghost">
        <Icon name="photoCards" size={15} />
        전체 보기
      </Link>
    </div>
  );
});

export const curatorCatalog = new Catalog<ReactCatalogComponent, FunctionImplementation>(
  CURATOR_CATALOG_ID,
  "0.9",
  [
    CuratorLayout,
    SummaryBanner,
    KpiStrip,
    FilterChipBar,
    MediaCardGrid,
    LookbookBundleList,
    PlaylistDraftCard,
    QuickActionRow,
  ],
  V09_SPEC_FUNCTIONS,
);
