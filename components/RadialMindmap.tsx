"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import Icon from "@/components/Icon";
import { displayTitle, formatDuration, formatResolution } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { EMPTY_FILTER, toLibraryQuery } from "@/lib/media-filter";
import {
  UNASSIGNED_PERSON_ID,
  UNTAGGED_GROUP_ID,
  buildMindmapDrilldown,
  buildMindmapOverview,
  computeFitTransform,
  computePinchTransform,
  type MindmapArtistSeed,
  type MindmapBounds,
  type MindmapGroupBy,
  type MindmapHubNode,
  type MindmapMediaItem,
} from "@/lib/mindmap-layout";
import styles from "./RadialMindmap.module.css";

interface RadialMindmapProps {
  items: MindmapMediaItem[];
  artists?: MindmapArtistSeed[];
  totalVideos?: number;
  initialGroupBy?: MindmapGroupBy;
  initialFocusId?: string | null;
  listQuery?: string;
  playByPerson?: boolean;
  compact?: boolean;
  loading?: boolean;
  allowGroupSwitch?: boolean;
  onFilterPerson?: (name: string) => void;
  onFilterTag?: (tag: string) => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.85;

function measureFitTransform(
  vp: HTMLDivElement | null,
  hud: HTMLDivElement | null,
  graph: { width: number; height: number; bounds: MindmapBounds },
  fullscreen: boolean,
  compact: boolean,
  hasDrilldown: boolean,
): { zoom: number; panX: number; panY: number } {
  if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) {
    return { zoom: hasDrilldown ? (compact ? 0.86 : 0.94) : (compact ? 0.82 : 0.9), panX: 0, panY: 0 };
  }
  const insetTop = Math.max(60, (hud?.offsetHeight ?? 40) + 22);
  return computeFitTransform({
    viewportWidth: vp.clientWidth,
    viewportHeight: vp.clientHeight,
    worldWidth: graph.width,
    worldHeight: graph.height,
    bounds: graph.bounds,
    insetTop,
    insetBottom: 56,
    insetX: 24,
    minZoom: MIN_ZOOM,
    maxZoom: fullscreen ? 1.2 : 1.0,
  });
}

function resolveHubThumb(node: MindmapHubNode): string | null {
  if (node.photo) return node.photo;
  if (node.coverId) return getThumbnailSrc(node.coverId, node.coverPath);
  return null;
}

export default function RadialMindmap({
  items,
  artists,
  totalVideos,
  initialGroupBy = "person",
  initialFocusId = null,
  listQuery = "",
  playByPerson = false,
  compact = false,
  loading = false,
  allowGroupSwitch = true,
  onFilterPerson,
  onFilterTag,
}: RadialMindmapProps) {
  const [groupBy, setGroupBy] = useState<MindmapGroupBy>(initialGroupBy);
  const [focusState, setFocusState] = useState<{ seed: string | null; id: string | null }>({
    seed: initialFocusId,
    id: initialFocusId,
  });
  const [search, setSearch] = useState("");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<MindmapMediaItem | null>(null);
  const [transform, setTransform] = useState({ zoom: compact ? 0.82 : 0.9, panX: 0, panY: 0 });
  const [dragging, setDragging] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [expandState, setExpandState] = useState<{
    focusKey: string;
    branchId: string | null;
    showAll: boolean;
  }>({ focusKey: "", branchId: null, showAll: false });

  const transformRef = useRef(transform);
  const viewportRef = useRef<HTMLDivElement>(null);
  const hudTopRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{ pointerId: number; x: number; y: number; panX: number; panY: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startMidOffsetX: number;
    startMidOffsetY: number;
    startZoom: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const hasAdjustedViewRef = useRef(false);

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  const focusId = focusState.seed === initialFocusId ? focusState.id : initialFocusId;
  const focusKey = `${groupBy}:${focusId ?? ""}`;
  const expandedBranchId = expandState.focusKey === focusKey ? expandState.branchId : null;
  const showAll = expandState.focusKey === focusKey ? expandState.showAll : false;

  const overview = useMemo(
    () => buildMindmapOverview(items, { groupBy, artists, search, totalVideos }),
    [artists, groupBy, items, search, totalVideos],
  );

  const drilldown = useMemo(
    () =>
      focusId
        ? buildMindmapDrilldown(items, { focusId, groupBy, artists, search, expandedBranchId, showAll })
        : null,
    [artists, expandedBranchId, focusId, groupBy, items, search, showAll],
  );

  const activeGraph = drilldown ?? overview;
  const isEmpty = overview.nodes.length === 0 && !drilldown;
  const hasDrilldown = Boolean(drilldown);

  const hoveredBranchId = useMemo(
    () => (hoveredId && drilldown ? drilldown.videos.find(v => v.media.id === hoveredId)?.branchId ?? null : null),
    [drilldown, hoveredId],
  );

  useEffect(() => {
    if (!fullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        hasAdjustedViewRef.current = false;
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [fullscreen]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || isEmpty) return;
    const onWheel = (e: WheelEvent) => {
      // 일반 모드에서는 페이지 세로 스크롤을 통과시키고 Ctrl/Meta+휠만 줌, 전체화면에서는 일반 휠도 줌 허용
      if (!fullscreen && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      hasAdjustedViewRef.current = true;
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      setTransform(prev => ({
        ...prev,
        zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((prev.zoom + delta).toFixed(2)))),
      }));
    };
    // iOS Safari 등에서 두 손가락 터치 이동 시 페이지 전체 핀치 줌이 가로채지 않도록 방지
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
      }
    };
    const onWindowPointerEnd = (e: PointerEvent) => {
      if (!activePointersRef.current.has(e.pointerId)) return;
      activePointersRef.current.delete(e.pointerId);
      if (pinchRef.current && activePointersRef.current.size < 2) {
        pinchRef.current = null;
        suppressClickUntilRef.current = Date.now() + 260;
        dragOriginRef.current = null;
        setDragging(false);
      } else if (dragOriginRef.current?.pointerId === e.pointerId) {
        dragOriginRef.current = null;
        setDragging(false);
      }
    };
    const pointersMap = activePointersRef.current;
    vp.addEventListener("wheel", onWheel, { passive: false });
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    return () => {
      vp.removeEventListener("wheel", onWheel);
      vp.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      pointersMap.clear();
      pinchRef.current = null;
      dragOriginRef.current = null;
    };
  }, [isEmpty, fullscreen]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || isEmpty || typeof ResizeObserver === "undefined") return;
    const applyFit = () => {
      if (hasAdjustedViewRef.current) return;
      const next = measureFitTransform(vp, hudTopRef.current, activeGraph, fullscreen, compact, hasDrilldown);
      setTransform(prev =>
        prev.zoom === next.zoom && prev.panX === next.panX && prev.panY === next.panY ? prev : next,
      );
    };
    const observer = new ResizeObserver(applyFit);
    observer.observe(vp);
    return () => observer.disconnect();
  }, [isEmpty, fullscreen, compact, hasDrilldown, activeGraph]);

  const setFocus = (nextId: string | null) => {
    hasAdjustedViewRef.current = false;
    setFocusState({ seed: initialFocusId, id: nextId });
    setHoveredId(null);
    setSelectedVideo(null);
  };

  const handleGroupSwitch = (nextGroup: MindmapGroupBy) => {
    if (nextGroup === groupBy) return;
    hasAdjustedViewRef.current = false;
    setGroupBy(nextGroup);
    setFocusState({ seed: initialFocusId, id: null });
    setHoveredId(null);
    setSelectedVideo(null);
  };

  const resetView = () => {
    hasAdjustedViewRef.current = false;
    setTransform(
      measureFitTransform(viewportRef.current, hudTopRef.current, activeGraph, fullscreen, compact, hasDrilldown),
    );
  };

  const toggleFullscreen = () => {
    hasAdjustedViewRef.current = false;
    setFullscreen(prev => !prev);
  };

  const toggleBranchExpand = (branchId: string) => {
    hasAdjustedViewRef.current = false;
    setExpandState(prev => ({
      focusKey,
      branchId: prev.focusKey === focusKey && prev.branchId === branchId && !prev.showAll ? null : branchId,
      showAll: false,
    }));
  };

  const toggleShowAll = () => {
    hasAdjustedViewRef.current = false;
    setExpandState(prev => ({
      focusKey,
      branchId: null,
      showAll: prev.focusKey === focusKey ? !prev.showAll : true,
    }));
  };

  const overflowHref = useMemo(() => {
    if (!drilldown) return "/library";
    if (drilldown.center.kind === "person" && drilldown.center.id !== UNASSIGNED_PERSON_ID) {
      return `/persons/${encodeURIComponent(drilldown.center.id)}`;
    }
    if (drilldown.center.kind === "tag" && drilldown.center.id !== UNTAGGED_GROUP_ID) {
      return `/library?tag=${encodeURIComponent(drilldown.center.id)}`;
    }
    return "/library";
  }, [drilldown]);

  const playbackQuery = playByPerson && selectedVideo?.person
    ? toLibraryQuery({ ...EMPTY_FILTER, person: selectedVideo.person.name })
    : listQuery;

  const mindmapBody = (
    <div
      className={`${styles.wrap}${fullscreen ? ` ${styles.fullscreen}` : ""}`}
      role={fullscreen ? "dialog" : undefined}
      aria-modal={fullscreen ? true : undefined}
      aria-label={fullscreen ? "마인드맵 전체화면" : undefined}
    >
      <div className={styles.toolbar}>
        <label className={styles.searchBox}>
          <Icon name="search" size={14} />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="인물·태그·곡명 하이라이트"
            aria-label="마인드맵 노드 검색"
          />
        </label>

        <div className={styles.toolbarActions}>
          {allowGroupSwitch && (
            <div className={styles.segmented} role="group" aria-label="마인드맵 기준">
              <button
                type="button"
                className={styles.segBtn}
                aria-pressed={groupBy === "person"}
                onClick={() => handleGroupSwitch("person")}
              >
                인물 중심
              </button>
              <button
                type="button"
                className={styles.segBtn}
                aria-pressed={groupBy === "tag"}
                onClick={() => handleGroupSwitch("tag")}
              >
                태그 중심
              </button>
            </div>
          )}

          <button
            type="button"
            className={styles.fullscreenBtn}
            aria-pressed={fullscreen}
            onClick={toggleFullscreen}
            title={fullscreen ? "전체화면 닫기 (ESC)" : "전체화면으로 크게 보기"}
          >
            <Icon name={fullscreen ? "minimize" : "maximize"} size={14} />
            <span>{fullscreen ? "전체화면 닫기" : "전체화면"}</span>
          </button>
        </div>
      </div>

      <div data-mindmap-stage className={`${styles.stageShell}${compact ? ` ${styles.compact}` : ""}`} aria-busy={loading}>
        <div ref={hudTopRef} className={styles.hudTop}>
          {drilldown ? (
            <>
              <button type="button" className={styles.hudBtn} onClick={() => setFocus(null)}>
                <Icon name="arrowLeft" size={14} />
                전체 {groupBy === "person" ? `${overview.totalNodes}명` : `${overview.totalNodes}개 태그`} 조감으로
              </button>
              <span className={styles.hudInfo}>
                {drilldown.center.label} 중심 · {drilldown.totalMatchedVideos.toLocaleString()}편
              </span>
              {drilldown.overflowCount > 0 && !showAll && (
                <button type="button" className={styles.hudBtn} onClick={toggleShowAll}>
                  <Icon name="maximize" size={13} />
                  {drilldown.totalMatchedVideos <= 48
                    ? `전체 펼치기 (${drilldown.totalMatchedVideos}편)`
                    : "최대 48편 펼치기"}
                </button>
              )}
              {showAll && (
                <button type="button" className={styles.hudBtn} onClick={toggleShowAll}>
                  <Icon name="minimize" size={13} />
                  기본 보기로 접기
                </button>
              )}
              {drilldown.overflowCount > 0 && (
                <Link href={overflowHref} className={styles.hudLink}>
                  +{drilldown.overflowCount}편 더 보기
                  <Icon name="chevronRight" size={13} />
                </Link>
              )}
            </>
          ) : (
            <span className={styles.hudInfo}>
              {groupBy === "person" ? `인물 ${overview.totalNodes}명` : `태그 ${overview.totalNodes}개`} · 영상{" "}
              {overview.totalVideos.toLocaleString()}편 — 원을 누르면 가지가 펼쳐집니다
            </span>
          )}
          {loading && <span className={styles.hudInfo}>불러오는 중...</span>}
        </div>

        {isEmpty ? (
          <div className={styles.emptyState}>
            <Icon name="mindmap" size={28} />
            <p>마인드맵에 표시할 영상이나 분류가 없습니다.</p>
          </div>
        ) : (
          <div
            ref={viewportRef}
            className={`${styles.viewport}${dragging ? ` ${styles.dragging}` : ""}`}
            onClickCapture={e => {
              if (Date.now() < suppressClickUntilRef.current) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            onPointerDown={e => {
              const isInteractive = Boolean((e.target as HTMLElement).closest("button, a, input"));
              if (e.pointerType === "touch" || !isInteractive) {
                activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              }

              // 두 손가락 터치가 모이면 즉시 핀치 줌 모드로 전환 (버튼 위에서 시작해도 동작)
              if (activePointersRef.current.size === 2 && viewportRef.current) {
                const [p1, p2] = [...activePointersRef.current.values()];
                const rect = viewportRef.current.getBoundingClientRect();
                const centerX = rect.left + rect.width / 2;
                const centerY = rect.top + rect.height / 2;
                const cur = transformRef.current;
                dragOriginRef.current = null;
                setDragging(true);
                hasAdjustedViewRef.current = true;
                suppressClickUntilRef.current = Date.now() + 350;
                pinchRef.current = {
                  startDist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
                  startMidOffsetX: (p1.x + p2.x) / 2 - centerX,
                  startMidOffsetY: (p1.y + p2.y) / 2 - centerY,
                  startZoom: cur.zoom,
                  startPanX: cur.panX,
                  startPanY: cur.panY,
                };
                return;
              }

              if (isInteractive || activePointersRef.current.size > 1) return;
              // 모바일 일반(비전체화면) 모드에서는 한 손가락 세로 스와이프로 페이지를 스크롤할 수 있게 둔다
              // (두 손가락 핀치 줌·이동과 전체화면 1손가락 이동은 그대로 유지)
              if (e.pointerType === "touch" && !fullscreen) return;
              setDragging(true);
              dragOriginRef.current = {
                pointerId: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                panX: transform.panX,
                panY: transform.panY,
              };
              viewportRef.current?.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e => {
              if (activePointersRef.current.has(e.pointerId)) {
                activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              }

              if (pinchRef.current && activePointersRef.current.size >= 2 && viewportRef.current) {
                const [p1, p2] = [...activePointersRef.current.values()];
                const rect = viewportRef.current.getBoundingClientRect();
                const currentMidOffsetX = (p1.x + p2.x) / 2 - (rect.left + rect.width / 2);
                const currentMidOffsetY = (p1.y + p2.y) / 2 - (rect.top + rect.height / 2);
                const next = computePinchTransform({
                  startDist: pinchRef.current.startDist,
                  currentDist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
                  startMidOffsetX: pinchRef.current.startMidOffsetX,
                  startMidOffsetY: pinchRef.current.startMidOffsetY,
                  currentMidOffsetX,
                  currentMidOffsetY,
                  startZoom: pinchRef.current.startZoom,
                  startPanX: pinchRef.current.startPanX,
                  startPanY: pinchRef.current.startPanY,
                  minZoom: MIN_ZOOM,
                  maxZoom: MAX_ZOOM,
                });
                suppressClickUntilRef.current = Date.now() + 260;
                setTransform(next);
                return;
              }

              const origin = dragOriginRef.current;
              if (!origin || origin.pointerId !== e.pointerId) return;
              const dx = e.clientX - origin.x;
              const dy = e.clientY - origin.y;
              if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
                hasAdjustedViewRef.current = true;
              }
              setTransform(prev => ({
                ...prev,
                panX: origin.panX + dx,
                panY: origin.panY + dy,
              }));
            }}
            onPointerUp={e => {
              activePointersRef.current.delete(e.pointerId);
              if (pinchRef.current && activePointersRef.current.size < 2) {
                pinchRef.current = null;
                suppressClickUntilRef.current = Date.now() + 260;
                dragOriginRef.current = null;
                setDragging(false);
                return;
              }
              if (dragOriginRef.current?.pointerId === e.pointerId) {
                dragOriginRef.current = null;
                setDragging(false);
              }
            }}
            onPointerCancel={e => {
              activePointersRef.current.delete(e.pointerId);
              if (pinchRef.current && activePointersRef.current.size < 2) {
                pinchRef.current = null;
                dragOriginRef.current = null;
                setDragging(false);
                return;
              }
              if (dragOriginRef.current?.pointerId === e.pointerId) {
                dragOriginRef.current = null;
                setDragging(false);
              }
            }}
          >
            <div
              className={styles.world}
              style={{
                width: `${activeGraph.width}px`,
                height: `${activeGraph.height}px`,
                transform: `translate(calc(-50% + ${transform.panX}px), calc(-50% + ${transform.panY}px)) scale(${transform.zoom})`,
              }}
            >
              <svg
                className={styles.edgeLayer}
                viewBox={`0 0 ${activeGraph.width} ${activeGraph.height}`}
                aria-hidden="true"
              >
                {activeGraph.edges.map(edge => {
                  const isHoverHit =
                    hoveredId !== null &&
                    (edge.targetId === hoveredId ||
                      edge.sourceId === hoveredId ||
                      (hoveredBranchId !== null && edge.sourceId === "center" && edge.targetId === hoveredBranchId));
                  const isHoverDim = hoveredId !== null && !isHoverHit;
                  const className = [
                    styles.edge,
                    edge.kind === "peer" ? styles.edgePeer : "",
                    edge.highlighted || isHoverHit ? styles.edgeHighlight : "",
                    edge.dimmed || isHoverDim ? styles.edgeDim : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return <path key={edge.id} d={edge.d} className={className} />;
                })}
              </svg>

              {!drilldown ? (
                <>
                  <div
                    className={styles.node}
                    style={{ left: `${overview.centerX}px`, top: `${overview.centerY}px` }}
                  >
                    <button
                      type="button"
                      data-mindmap-center
                      className={styles.centerHub}
                      onClick={resetView}
                      title="화면 가운데로 맞춤"
                    >
                      <strong>내 아카이브</strong>
                      <span>
                        {overview.totalNodes} {groupBy === "person" ? "인물" : "태그"} · {overview.totalVideos.toLocaleString()}편
                      </span>
                    </button>
                  </div>

                  {overview.nodes.map(node => {
                    const thumb = resolveHubThumb(node);
                    const isHovered = hoveredId === node.id;
                    const isHoverDim = hoveredId !== null && !isHovered;
                    const cls = [
                      styles.node,
                      node.dimmed || isHoverDim ? styles.nodeDim : "",
                      node.matched || isHovered ? styles.nodeHighlight : "",
                    ]
                      .filter(Boolean)
                      .join(" ");

                    return (
                      <div
                        key={node.id}
                        className={cls}
                        style={{ left: `${node.x}px`, top: `${node.y}px` }}
                        onMouseEnter={() => setHoveredId(node.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        <button
                          type="button"
                          className={styles.hubBtn}
                          onClick={() => setFocus(node.id)}
                          title={`${node.label} · ${node.count}편 (클릭해 가지 펼치기)`}
                        >
                          <span
                            data-mindmap-avatar
                            className={`${styles.hubAvatar}${node.hasNew ? ` ${styles.hasNew}` : ""}`}
                            style={{ width: `${node.size}px`, height: `${node.size}px` }}
                          >
                            {thumb ? (
                              <Image src={thumb} alt="" fill unoptimized sizes="88px" className={styles.coverImg} />
                            ) : (
                              <span className={styles.avatarInitial}>
                                {node.kind === "tag" ? "#" : node.label.charAt(0)}
                              </span>
                            )}
                          </span>
                          <span className={styles.hubLabel}>
                            <span className={styles.hubLabelText}>{node.label}</span>
                            <em>{node.count}</em>
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </>
              ) : (
                <>
                  <div
                    className={styles.node}
                    style={{ left: `${drilldown.center.x}px`, top: `${drilldown.center.y}px` }}
                  >
                    <button
                      type="button"
                      className={styles.hubBtn}
                      onClick={() => setFocus(null)}
                      title="전체 조감으로 돌아가기"
                    >
                      <span
                        data-mindmap-avatar
                        className={`${styles.hubAvatar} ${styles.focusAvatar}`}
                        style={{ width: `${drilldown.center.size}px`, height: `${drilldown.center.size}px` }}
                      >
                        {(() => {
                          const thumb = resolveHubThumb(drilldown.center);
                          return thumb ? (
                            <Image src={thumb} alt="" fill unoptimized sizes="100px" className={styles.coverImg} />
                          ) : (
                            <span className={styles.avatarInitial}>
                              {drilldown.center.kind === "tag" ? "#" : drilldown.center.label.charAt(0)}
                            </span>
                          );
                        })()}
                      </span>
                      <span className={`${styles.hubLabel} ${styles.focusLabel}`}>
                        <span className={styles.hubLabelText}>{drilldown.center.label}</span>
                        <em>{drilldown.totalMatchedVideos}편</em>
                      </span>
                    </button>
                  </div>

                  {drilldown.branches.map(branch => {
                    const isExpanded = expandedBranchId === branch.id;
                    const canToggle = branch.shownCount < branch.count || isExpanded;
                    const hiddenInBranch = Math.max(0, branch.count - branch.shownCount);
                    return (
                      <div
                        key={branch.id}
                        className={`${styles.node}${branch.matched ? ` ${styles.nodeHighlight}` : ""}`}
                        style={{ left: `${branch.x}px`, top: `${branch.y}px` }}
                        onMouseEnter={() => setHoveredId(branch.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        {canToggle ? (
                          <button
                            type="button"
                            className={`${styles.branchPill} ${styles.branchPillInteractive}${isExpanded ? ` ${styles.branchPillExpanded}` : ""}`}
                            data-kind={branch.kind}
                            aria-expanded={isExpanded}
                            onClick={() => toggleBranchExpand(branch.id)}
                            title={
                              isExpanded
                                ? "가지 접기"
                                : `${branch.label}의 나머지 ${hiddenInBranch}편까지 펼치기`
                            }
                          >
                            <span>{branch.label}</span>
                            <em>{branch.count}</em>
                            <span className={styles.branchMore}>
                              {isExpanded ? "접기" : `+${hiddenInBranch}`}
                            </span>
                          </button>
                        ) : (
                          <span className={styles.branchPill} data-kind={branch.kind}>
                            <span>{branch.label}</span>
                            <em>{branch.count}</em>
                          </span>
                        )}
                      </div>
                    );
                  })}

                  {drilldown.videos.map(vNode => {
                    const thumb = getThumbnailSrc(vNode.media.id, vNode.media.thumbnailPath);
                    const res = formatResolution(vNode.media.height);
                    const dur = formatDuration(vNode.media.durationSec);
                    const cls = [
                      styles.node,
                      vNode.dimmed ? styles.nodeDim : "",
                      vNode.matched ? styles.nodeHighlight : "",
                    ]
                      .filter(Boolean)
                      .join(" ");

                    return (
                      <div
                        key={vNode.media.id}
                        className={cls}
                        style={{ left: `${vNode.x}px`, top: `${vNode.y}px` }}
                        onMouseEnter={() => setHoveredId(vNode.media.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        <button
                          type="button"
                          className={styles.videoCard}
                          onClick={() => setSelectedVideo(vNode.media)}
                          title={vNode.media.title}
                        >
                          <span className={styles.videoThumb}>
                            {thumb ? (
                              <Image src={thumb} alt="" fill unoptimized sizes="148px" className={styles.coverImg} />
                            ) : (
                              <Icon name="film" size={20} />
                            )}
                            {res && <span className={styles.videoRes}>{res}</span>}
                            {dur && <span className={styles.videoDur}>{dur}</span>}
                          </span>
                          <span className={styles.videoTitle}>{displayTitle(vNode.media.title)}</span>
                        </button>
                      </div>
                    );
                  })}

                  {drilldown.peers.map(peer => {
                    const thumb = resolveHubThumb(peer);
                    return (
                      <div
                        key={peer.id}
                        className={styles.node}
                        style={{ left: `${peer.x}px`, top: `${peer.y}px` }}
                        onMouseEnter={() => setHoveredId(peer.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        <button
                          type="button"
                          className={styles.hubBtn}
                          onClick={() => setFocus(peer.id)}
                          title={`${peer.label} 마인드맵으로 이동`}
                        >
                          <span
                            data-mindmap-avatar
                            className={`${styles.hubAvatar} ${styles.peerAvatar}`}
                            style={{ width: `${peer.size}px`, height: `${peer.size}px` }}
                          >
                            {thumb ? (
                              <Image src={thumb} alt="" fill unoptimized sizes="60px" className={styles.coverImg} />
                            ) : (
                              <span className={styles.avatarInitial}>
                                {peer.kind === "tag" ? "#" : peer.label.charAt(0)}
                              </span>
                            )}
                          </span>
                          <span className={styles.hubLabel}>
                            <span className={styles.hubLabelText}>{peer.label}</span>
                            <em>관련</em>
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        )}

        {selectedVideo && (
          <aside className={styles.previewCard} aria-label="선택한 영상 미리보기">
            <div className={styles.previewHead}>
              <h3>{displayTitle(selectedVideo.title)}</h3>
              <button
                type="button"
                className={styles.previewClose}
                onClick={() => setSelectedVideo(null)}
                aria-label="미리보기 닫기" title="미리보기 닫기"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            <div className={styles.previewThumb}>
              {(() => {
                const thumb = getThumbnailSrc(selectedVideo.id, selectedVideo.thumbnailPath);
                return thumb ? (
                  <Image src={thumb} alt="" fill unoptimized sizes="300px" className={styles.coverImg} />
                ) : (
                  <Icon name="film" size={26} />
                );
              })()}
              {formatResolution(selectedVideo.height) && (
                <span className={styles.videoRes}>{formatResolution(selectedVideo.height)}</span>
              )}
              {formatDuration(selectedVideo.durationSec) && (
                <span className={styles.videoDur}>{formatDuration(selectedVideo.durationSec)}</span>
              )}
            </div>
            <p className={styles.previewMeta}>
              {[
                selectedVideo.person?.name,
                `조회수 ${selectedVideo.viewCount.toLocaleString()}`,
                selectedVideo.tags.slice(0, 3).map(t => `#${t}`).join(" "),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className={styles.previewActions}>
              <Link href={`/play/${selectedVideo.id}${playbackQuery}`} className="btn btn-primary btn-sm">
                <Icon name="play" size={14} />
                바로 재생
              </Link>
              {selectedVideo.person?.id && (
                <Link href={`/persons/${selectedVideo.person.id}`} className="btn btn-secondary btn-sm">
                  <Icon name="user" size={14} />
                  인물 허브
                </Link>
              )}
              {selectedVideo.person?.name && onFilterPerson && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setFullscreen(false);
                    onFilterPerson(selectedVideo.person!.name);
                  }}
                >
                  필터 적용
                </button>
              )}
              {!selectedVideo.person?.name && selectedVideo.tags[0] && onFilterTag && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setFullscreen(false);
                    onFilterTag(selectedVideo.tags[0]);
                  }}
                >
                  #{selectedVideo.tags[0]} 필터
                </button>
              )}
            </div>
          </aside>
        )}

        <div className={styles.zoomControls}>
          <button
            type="button"
            className={styles.zoomBtn}
            onClick={() => {
              hasAdjustedViewRef.current = true;
              setTransform(prev => ({ ...prev, zoom: Math.max(MIN_ZOOM, Number((prev.zoom - 0.12).toFixed(2))) }));
            }}
            aria-label="축소"
            title={fullscreen ? "축소 (마우스 휠)" : "축소 (Ctrl+휠)"}
          >
            −
          </button>
          <span className={styles.zoomLabel}>{Math.round(transform.zoom * 100)}%</span>
          <button
            type="button"
            className={styles.zoomBtn}
            onClick={() => {
              hasAdjustedViewRef.current = true;
              setTransform(prev => ({ ...prev, zoom: Math.min(MAX_ZOOM, Number((prev.zoom + 0.12).toFixed(2))) }));
            }}
            aria-label="확대"
            title={fullscreen ? "확대 (마우스 휠)" : "확대 (Ctrl+휠)"}
          >
            +
          </button>
          <button type="button" className={styles.zoomFit} onClick={resetView} title="화면에 꽉 차게 맞춤">
            맞춤
          </button>
          <button
            type="button"
            className={styles.zoomBtn}
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "전체화면 닫기" : "전체화면"}
            title={fullscreen ? "전체화면 닫기 (ESC)" : "전체화면으로 크게 보기"}
          >
            <Icon name={fullscreen ? "minimize" : "maximize"} size={14} />
          </button>
        </div>
      </div>
    </div>
  );

  if (fullscreen && typeof document !== "undefined") {
    return createPortal(mindmapBody, document.body);
  }
  return mindmapBody;
}
