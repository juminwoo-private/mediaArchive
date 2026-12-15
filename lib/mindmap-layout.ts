import { featuredMusic } from "./featured-caption";
import { personImageSrc } from "./media-url";

export const MINDMAP_WIDTH = 1200;
export const MINDMAP_HEIGHT = 820;
export const MINDMAP_CENTER = { x: 600, y: 410 };

export const VIDEO_CARD_WIDTH = 144;
export const VIDEO_CARD_HEIGHT = 120;

export const UNASSIGNED_PERSON_ID = "__unassigned__";
export const UNTAGGED_GROUP_ID = "__untagged__";

export interface MindmapBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type MindmapGroupBy = "person" | "tag";

export interface MindmapMediaItem {
  id: string;
  title: string;
  memo?: string | null;
  thumbnailPath?: string | null;
  durationSec?: number | null;
  height?: number | null;
  viewCount: number;
  person?: { id: string; name: string; profileImage?: string | null } | null;
  tags: string[];
  hasNew?: boolean;
}

export interface MindmapArtistSeed {
  id: string;
  name: string;
  count: number;
  photo?: string | null;
  coverId?: string;
  coverPath?: string | null;
  hasNew?: boolean;
}

export interface MindmapHubNode {
  id: string;
  kind: "person" | "tag";
  label: string;
  count: number;
  x: number;
  y: number;
  size: number;
  photo?: string | null;
  coverId?: string;
  coverPath?: string | null;
  hasNew?: boolean;
  topTag?: string;
  matched: boolean;
  dimmed: boolean;
}

export interface MindmapBranchNode {
  id: string;
  kind: "tag" | "person" | "song";
  label: string;
  count: number;
  shownCount: number;
  expanded: boolean;
  x: number;
  y: number;
  matched: boolean;
}

export interface MindmapVideoNode {
  media: MindmapMediaItem;
  branchId: string;
  x: number;
  y: number;
  matched: boolean;
  dimmed: boolean;
}

export interface MindmapEdge {
  id: string;
  sourceId: string;
  targetId: string;
  d: string;
  kind: "primary" | "branch" | "peer";
  dimmed: boolean;
  highlighted: boolean;
}

export interface MindmapOverviewGraph {
  groupBy: MindmapGroupBy;
  totalNodes: number;
  totalVideos: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  bounds: MindmapBounds;
  nodes: MindmapHubNode[];
  edges: MindmapEdge[];
}

export interface MindmapDrilldownGraph {
  groupBy: MindmapGroupBy;
  width: number;
  height: number;
  bounds: MindmapBounds;
  center: MindmapHubNode;
  branches: MindmapBranchNode[];
  videos: MindmapVideoNode[];
  peers: MindmapHubNode[];
  edges: MindmapEdge[];
  overflowCount: number;
  totalMatchedVideos: number;
}

const MAX_DRILLDOWN_BRANCHES = 6;
const MAX_EXPANDED_BRANCHES = 12;
const MAX_TOTAL_DRILLDOWN_VIDEOS = 16;
const MAX_EXPANDED_DRILLDOWN_VIDEOS = 48;

function normalizedQuery(search?: string): string {
  return (search ?? "").normalize("NFC").trim().toLowerCase();
}

function matchesSearch(q: string, ...fields: Array<string | undefined | null>): boolean {
  if (!q) return false;
  return fields.some(f => Boolean(f && f.normalize("NFC").toLowerCase().includes(q)));
}

function nodeDiameter(count: number): number {
  return Math.min(82, 46 + Math.round(Math.log2(Math.max(1, count) + 1) * 12));
}

function curvedEdgePath(x1: number, y1: number, x2: number, y2: number, curveOffset = 22): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = (x1 + x2) / 2 + nx * curveOffset;
  const cy = (y1 + y2) / 2 + ny * curveOffset;
  return `M ${Math.round(x1)} ${Math.round(y1)} Q ${Math.round(cx)} ${Math.round(cy)} ${Math.round(x2)} ${Math.round(y2)}`;
}

interface CollisionBox {
  id: string;
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  weight: number;
}

/** 결정적 AABB 충돌 해소: 카드·노드·가지가 서로 겹치지 않도록 점진적으로 밀어낸다 */
function resolveNodeCollisions(
  boxes: CollisionBox[],
  centerRef: { x: number; y: number },
  gap: number,
  maxIterations = 90,
): void {
  for (let iter = 0; iter < maxIterations; iter++) {
    let moved = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const totalW = a.weight + b.weight;
        if (totalW <= 0) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = a.halfW + b.halfW + gap - Math.abs(dx);
        const overlapY = a.halfH + b.halfH + gap - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;

        const pushA = a.weight / totalW;
        const pushB = b.weight / totalW;

        if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
          const rx = b.x - centerRef.x || 1;
          const ry = b.y - centerRef.y || -1;
          const len = Math.hypot(rx, ry) || 1;
          a.x -= (rx / len) * 16 * pushA;
          a.y -= (ry / len) * 16 * pushA;
          b.x += (rx / len) * 16 * pushB;
          b.y += (ry / len) * 16 * pushB;
        } else if (overlapX < overlapY) {
          const sign = dx >= 0 ? 1 : -1;
          a.x -= sign * overlapX * pushA;
          b.x += sign * overlapX * pushB;
        } else {
          const sign = dy >= 0 ? 1 : -1;
          a.y -= sign * overlapY * pushA;
          b.y += sign * overlapY * pushB;
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
}

function finalizeGraphBounds(boxes: CollisionBox[], pad = 28): {
  width: number;
  height: number;
  shiftX: number;
  shiftY: number;
  bounds: MindmapBounds;
} {
  if (boxes.length === 0) {
    return {
      width: MINDMAP_WIDTH,
      height: MINDMAP_HEIGHT,
      shiftX: 0,
      shiftY: 0,
      bounds: { minX: 480, minY: 290, maxX: 720, maxY: 530 },
    };
  }

  let rawMinX = Infinity;
  let rawMinY = Infinity;
  let rawMaxX = -Infinity;
  let rawMaxY = -Infinity;
  for (const box of boxes) {
    rawMinX = Math.min(rawMinX, box.x - box.halfW);
    rawMinY = Math.min(rawMinY, box.y - box.halfH);
    rawMaxX = Math.max(rawMaxX, box.x + box.halfW);
    rawMaxY = Math.max(rawMaxY, box.y + box.halfH);
  }

  const spanX = rawMaxX - rawMinX;
  const spanY = rawMaxY - rawMinY;
  const width = Math.max(MINDMAP_WIDTH, Math.ceil(spanX + pad * 2));
  const height = Math.max(MINDMAP_HEIGHT, Math.ceil(spanY + pad * 2));
  const shiftX = width / 2 - (rawMinX + rawMaxX) / 2;
  const shiftY = height / 2 - (rawMinY + rawMaxY) / 2;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    box.x = Math.round(box.x + shiftX);
    box.y = Math.round(box.y + shiftY);
    minX = Math.min(minX, box.x - box.halfW);
    minY = Math.min(minY, box.y - box.halfH);
    maxX = Math.max(maxX, box.x + box.halfW);
    maxY = Math.max(maxY, box.y + box.halfH);
  }

  return {
    width,
    height,
    shiftX,
    shiftY,
    bounds: {
      minX: Math.round(minX),
      minY: Math.round(minY),
      maxX: Math.round(maxX),
      maxY: Math.round(maxY),
    },
  };
}

/** 실제 그래프 바운딩 박스와 HUD/컨트롤 안전 여백을 반영해 클리핑 없는 화면 맞춤 배율·위치 계산 */
export function computeFitTransform(params: {
  viewportWidth: number;
  viewportHeight: number;
  worldWidth: number;
  worldHeight: number;
  bounds: MindmapBounds;
  insetTop?: number;
  insetBottom?: number;
  insetX?: number;
  minZoom?: number;
  maxZoom?: number;
}): { zoom: number; panX: number; panY: number } {
  const insetTop = params.insetTop ?? 64;
  const insetBottom = params.insetBottom ?? 56;
  const insetX = params.insetX ?? 24;
  const minZoom = params.minZoom ?? 0.25;
  const maxZoom = params.maxZoom ?? 1;

  const availW = Math.max(120, params.viewportWidth - insetX * 2);
  const availH = Math.max(120, params.viewportHeight - insetTop - insetBottom);
  const contentW = Math.max(1, params.bounds.maxX - params.bounds.minX);
  const contentH = Math.max(1, params.bounds.maxY - params.bounds.minY);

  const rawZoom = Math.min(availW / contentW, availH / contentH, maxZoom);
  const zoom = Math.max(minZoom, Math.min(maxZoom, Math.floor(rawZoom * 100) / 100));

  const contentCenterX = (params.bounds.minX + params.bounds.maxX) / 2;
  const contentCenterY = (params.bounds.minY + params.bounds.maxY) / 2;
  const panX = Math.round((params.worldWidth / 2 - contentCenterX) * zoom);
  const panY = Math.round(
    (insetTop + availH / 2 - params.viewportHeight / 2) +
    (params.worldHeight / 2 - contentCenterY) * zoom,
  );

  return { zoom, panX, panY };
}

/** 두 손가락 핀치 제스처에서 손가락 중점 아래 월드 지점을 고정한 채 zoom·pan을 계산 */
export function computePinchTransform(params: {
  startDist: number;
  currentDist: number;
  startMidOffsetX: number;
  startMidOffsetY: number;
  currentMidOffsetX: number;
  currentMidOffsetY: number;
  startZoom: number;
  startPanX: number;
  startPanY: number;
  minZoom?: number;
  maxZoom?: number;
}): { zoom: number; panX: number; panY: number } {
  const minZoom = params.minZoom ?? 0.25;
  const maxZoom = params.maxZoom ?? 1.85;
  const safeStartDist = Math.max(1, params.startDist);
  const ratio = Math.max(0.01, params.currentDist) / safeStartDist;
  const zoom = Math.max(minZoom, Math.min(maxZoom, Number((params.startZoom * ratio).toFixed(3))));
  const safeStartZoom = Math.max(0.01, params.startZoom);
  const anchorX = (params.startMidOffsetX - params.startPanX) / safeStartZoom;
  const anchorY = (params.startMidOffsetY - params.startPanY) / safeStartZoom;

  return {
    zoom,
    panX: Math.round(params.currentMidOffsetX - anchorX * zoom),
    panY: Math.round(params.currentMidOffsetY - anchorY * zoom),
  };
}

function finalizeOverviewGraph(
  groupBy: MindmapGroupBy,
  totalVideos: number,
  nodes: MindmapHubNode[],
): MindmapOverviewGraph {
  const centerBox: CollisionBox = {
    id: "__center__",
    x: MINDMAP_CENTER.x,
    y: MINDMAP_CENTER.y,
    halfW: 64,
    halfH: 64,
    weight: 0,
  };
  const nodeBoxes: CollisionBox[] = nodes.map(node => ({
    id: node.id,
    x: node.x,
    y: node.y,
    halfW: Math.max(node.size / 2 + 14, 54),
    halfH: node.size / 2 + 24,
    weight: 1,
  }));
  const allBoxes = [centerBox, ...nodeBoxes];
  resolveNodeCollisions(allBoxes, MINDMAP_CENTER, 8, 90);
  const { width, height, bounds } = finalizeGraphBounds(allBoxes, 28);

  nodeBoxes.forEach((box, idx) => {
    nodes[idx].x = box.x;
    nodes[idx].y = box.y;
  });

  const edges: MindmapEdge[] = nodes.map(node => ({
    id: `center->${node.id}`,
    sourceId: "center",
    targetId: node.id,
    d: curvedEdgePath(centerBox.x, centerBox.y, node.x, node.y, 20),
    kind: "primary",
    dimmed: node.dimmed,
    highlighted: node.matched,
  }));

  return {
    groupBy,
    totalNodes: nodes.length,
    totalVideos,
    width,
    height,
    centerX: centerBox.x,
    centerY: centerBox.y,
    bounds,
    nodes,
    edges,
  };
}

function distributeRings<T>(entries: T[]): Array<{ item: T; x: number; y: number }> {
  const rings = [
    { capacity: 8, radius: 185, angleOffset: -Math.PI / 2 },
    { capacity: 16, radius: 325, angleOffset: -Math.PI / 2 + 0.18 },
    { capacity: Math.max(12, entries.length - 24), radius: 448, angleOffset: -Math.PI / 2 + 0.09 },
  ];

  const placed: Array<{ item: T; x: number; y: number }> = [];
  let cursor = 0;

  for (const ring of rings) {
    if (cursor >= entries.length) break;
    const slice = entries.slice(cursor, cursor + ring.capacity);
    cursor += slice.length;
    slice.forEach((item, idx) => {
      const angle = ring.angleOffset + (idx / slice.length) * Math.PI * 2;
      const x = MINDMAP_CENTER.x + Math.cos(angle) * ring.radius;
      const y = MINDMAP_CENTER.y + Math.sin(angle) * (ring.radius * 0.77);
      placed.push({ item, x: Math.round(x), y: Math.round(y) });
    });
  }

  return placed;
}

/** 1단계 전체 조감 마인드맵: 인물 중심 또는 태그 중심 동심원 배치 */
export function buildMindmapOverview(
  items: MindmapMediaItem[],
  options: {
    groupBy: MindmapGroupBy;
    artists?: MindmapArtistSeed[];
    search?: string;
    totalVideos?: number;
  },
): MindmapOverviewGraph {
  const q = normalizedQuery(options.search);
  const hasSearch = q.length > 0;

  if (options.groupBy === "tag") {
    const tagMap = new Map<string, { label: string; count: number; cover?: MindmapMediaItem; searchHit: boolean }>();
    let untaggedCount = 0;
    let untaggedCover: MindmapMediaItem | undefined;
    let untaggedHit = false;

    for (const item of items) {
      const uniqueTags = [...new Set(item.tags.filter(Boolean))];
      if (uniqueTags.length === 0) {
        untaggedCount++;
        if (!untaggedCover && item.thumbnailPath) untaggedCover = item;
        if (matchesSearch(q, item.title, item.person?.name, "태그 없음")) untaggedHit = true;
        continue;
      }
      for (const tag of uniqueTags) {
        const current = tagMap.get(tag) ?? { label: tag, count: 0, cover: item.thumbnailPath ? item : undefined, searchHit: false };
        current.count++;
        if (!current.cover && item.thumbnailPath) current.cover = item;
        if (matchesSearch(q, tag, item.title, item.person?.name)) current.searchHit = true;
        tagMap.set(tag, current);
      }
    }

    const entries = [...tagMap.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ko"))
      .slice(0, 36);

    if (untaggedCount > 0 && entries.length < 36) {
      entries.push({ label: "태그 없음", count: untaggedCount, cover: untaggedCover, searchHit: untaggedHit });
    }

    const placed = distributeRings(entries);
    const nodes: MindmapHubNode[] = placed.map(({ item, x, y }) => {
      const id = item.label === "태그 없음" ? UNTAGGED_GROUP_ID : item.label;
      const matched = hasSearch && (matchesSearch(q, item.label) || item.searchHit);
      return {
        id,
        kind: "tag",
        label: item.label === "태그 없음" ? item.label : `#${item.label}`,
        count: item.count,
        x,
        y,
        size: nodeDiameter(item.count),
        coverId: item.cover?.id,
        coverPath: item.cover?.thumbnailPath ?? null,
        matched,
        dimmed: hasSearch && !matched,
      };
    });

    return finalizeOverviewGraph("tag", options.totalVideos ?? items.length, nodes);
  }

  // 인물 중심 그룹화
  const bucketMap = new Map<string, {
    id: string;
    name: string;
    count: number;
    photo?: string | null;
    coverId?: string;
    coverPath?: string | null;
    hasNew?: boolean;
    tagCounts: Map<string, number>;
    searchHit: boolean;
  }>();

  for (const seed of options.artists ?? []) {
    bucketMap.set(seed.id, {
      id: seed.id,
      name: seed.name,
      count: seed.count,
      photo: seed.photo ?? null,
      coverId: seed.coverId,
      coverPath: seed.coverPath ?? null,
      hasNew: seed.hasNew,
      tagCounts: new Map(),
      searchHit: false,
    });
  }

  const fromItemsCounts = new Map<string, number>();
  for (const item of items) {
    const pid = item.person?.id ?? UNASSIGNED_PERSON_ID;
    const pname = item.person?.name ?? "미분류";
    fromItemsCounts.set(pid, (fromItemsCounts.get(pid) ?? 0) + 1);

    let bucket = bucketMap.get(pid);
    if (!bucket) {
      bucket = {
        id: pid,
        name: pname,
        count: 0,
        photo: item.person ? personImageSrc(item.person) : null,
        coverId: item.thumbnailPath ? item.id : undefined,
        coverPath: item.thumbnailPath ?? null,
        hasNew: item.hasNew,
        tagCounts: new Map(),
        searchHit: false,
      };
      bucketMap.set(pid, bucket);
    }

    if (!bucket.photo && item.person) {
      bucket.photo = personImageSrc(item.person);
    }
    if (!bucket.coverPath && item.thumbnailPath) {
      bucket.coverId = item.id;
      bucket.coverPath = item.thumbnailPath;
    }
    if (item.hasNew) bucket.hasNew = true;
    for (const t of item.tags) {
      if (t) bucket.tagCounts.set(t, (bucket.tagCounts.get(t) ?? 0) + 1);
    }
    if (matchesSearch(q, pname, item.title, ...item.tags)) {
      bucket.searchHit = true;
    }
  }

  // items 기반 집계가 실제 있으면 seed count 대신 items의 집계를 우선 적용(필터 적용 시 정확한 건수 반영)
  for (const [pid, itemCount] of fromItemsCounts) {
    const bucket = bucketMap.get(pid);
    if (bucket) {
      bucket.count = options.artists ? Math.max(bucket.count, itemCount) : itemCount;
    }
  }

  const sorted = [...bucketMap.values()]
    .filter(b => b.count > 0)
    .sort((a, b) => {
      if (a.id === UNASSIGNED_PERSON_ID) return 1;
      if (b.id === UNASSIGNED_PERSON_ID) return -1;
      return b.count - a.count || Number(Boolean(b.hasNew)) - Number(Boolean(a.hasNew)) || a.name.localeCompare(b.name, "ko");
    })
    .slice(0, 42);

  const placed = distributeRings(sorted);
  const nodes: MindmapHubNode[] = placed.map(({ item, x, y }) => {
    const topTag = [...item.tagCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const matched = hasSearch && (matchesSearch(q, item.name, topTag) || item.searchHit);
    return {
      id: item.id,
      kind: "person",
      label: item.name,
      count: item.count,
      x,
      y,
      size: nodeDiameter(item.count),
      photo: item.photo ?? null,
      coverId: item.coverId,
      coverPath: item.coverPath ?? null,
      hasNew: item.hasNew,
      topTag,
      matched,
      dimmed: hasSearch && !matched,
    };
  });

  return finalizeOverviewGraph("person", options.totalVideos ?? items.length, nodes);
}

function selectDrilldownGroups(
  entries: Array<{ id: string; kind: "tag" | "person" | "song"; label: string; videos: MindmapMediaItem[] }>,
  maxBranches: number,
  expandedBranchId?: string | null,
  remainderLabel = "기타 영상",
  remainderKind: "tag" | "person" | "song" = "song",
): Array<{ id: string; kind: "tag" | "person" | "song"; label: string; videos: MindmapMediaItem[] }> {
  const sorted = [...entries].sort((a, b) => b.videos.length - a.videos.length);
  if (sorted.length <= maxBranches) return sorted;

  const pinned =
    expandedBranchId && expandedBranchId !== "__other__"
      ? sorted.find(g => g.id === expandedBranchId)
      : undefined;
  const restSorted = pinned ? sorted.filter(g => g.id !== expandedBranchId) : sorted;

  const headSlots = Math.max(1, maxBranches - 1 - (pinned ? 1 : 0));
  const head = restSorted.slice(0, headSlots);
  if (pinned) head.push(pinned);
  const tail = restSorted.slice(headSlots);

  if (tail.length === 1) {
    head.push(tail[0]);
  } else if (tail.length > 1) {
    head.push({
      id: "__other__",
      kind: remainderKind,
      label: remainderLabel,
      videos: tail.flatMap(g => g.videos),
    });
  }
  return head.sort((a, b) => b.videos.length - a.videos.length);
}

/** 2단계 클릭 드릴다운: 선택한 인물(또는 태그)을 중심으로 하위 가지 + 영상 썸네일 노드 전개 */
export function buildMindmapDrilldown(
  items: MindmapMediaItem[],
  options: {
    focusId: string;
    groupBy: MindmapGroupBy;
    artists?: MindmapArtistSeed[];
    search?: string;
    expandedBranchId?: string | null;
    showAll?: boolean;
  },
): MindmapDrilldownGraph | null {
  const q = normalizedQuery(options.search);
  const hasSearch = q.length > 0;
  const maxBranches = options.showAll ? MAX_EXPANDED_BRANCHES : MAX_DRILLDOWN_BRANCHES;

  if (options.groupBy === "tag") {
    const tagVideos = items.filter(item =>
      options.focusId === UNTAGGED_GROUP_ID
        ? item.tags.length === 0
        : item.tags.includes(options.focusId),
    );
    if (tagVideos.length === 0) return null;

    const byPerson = new Map<string, { label: string; videos: MindmapMediaItem[] }>();
    for (const v of tagVideos) {
      const label = v.person?.name ?? "미분류";
      const pid = v.person?.id ?? UNASSIGNED_PERSON_ID;
      const entry = byPerson.get(pid) ?? { label, videos: [] };
      entry.videos.push(v);
      byPerson.set(pid, entry);
    }

    const branchGroups = selectDrilldownGroups(
      [...byPerson.entries()].map(([id, g]) => ({
        id,
        kind: "person" as const,
        label: g.label,
        videos: g.videos,
      })),
      maxBranches,
      options.expandedBranchId,
      "기타 인물",
      "person",
    );

    const cover = tagVideos.find(v => v.thumbnailPath);
    const center: MindmapHubNode = {
      id: options.focusId,
      kind: "tag",
      label: options.focusId === UNTAGGED_GROUP_ID ? "태그 없음" : `#${options.focusId}`,
      count: tagVideos.length,
      x: MINDMAP_CENTER.x,
      y: MINDMAP_CENTER.y,
      size: 92,
      coverId: cover?.id,
      coverPath: cover?.thumbnailPath ?? null,
      matched: hasSearch && matchesSearch(q, options.focusId),
      dimmed: false,
    };

    // 함께 등장하는 태그를 관련 허브로 연결
    const coTagCounts = new Map<string, number>();
    for (const v of tagVideos) {
      for (const t of v.tags) {
        if (t !== options.focusId) coTagCounts.set(t, (coTagCounts.get(t) ?? 0) + 1);
      }
    }
    const peerEntries = [...coTagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);

    const peers: MindmapHubNode[] = peerEntries.map(([tag, count], idx, arr) => {
      const angle = Math.PI * 0.72 - (idx / Math.max(1, arr.length - 1 || 1)) * Math.PI * 0.44;
      const x = Math.round(MINDMAP_CENTER.x + Math.cos(angle) * 355);
      const y = Math.round(MINDMAP_CENTER.y + Math.sin(angle) * 275);
      return {
        id: tag,
        kind: "tag",
        label: `#${tag}`,
        count,
        x,
        y,
        size: 50,
        matched: false,
        dimmed: false,
      };
    });

    const { branches, videos, shownCount } = layoutDrilldownBranches(
      branchGroups,
      hasSearch,
      q,
      peers.length > 0,
      { expandedBranchId: options.expandedBranchId, showAll: options.showAll },
    );

    const { width, height, bounds, edges } = finalizeDrilldownLayout(center, branches, videos, peers, hasSearch, q);

    return {
      groupBy: "tag",
      width,
      height,
      bounds,
      center,
      branches,
      videos,
      peers,
      edges,
      overflowCount: Math.max(0, tagVideos.length - shownCount),
      totalMatchedVideos: tagVideos.length,
    };
  }

  // 인물 중심 드릴다운
  const seed = options.artists?.find(a => a.id === options.focusId);
  const personVideos = items.filter(item =>
    options.focusId === UNASSIGNED_PERSON_ID
      ? !item.person
      : item.person?.id === options.focusId,
  );
  if (!seed && personVideos.length === 0) return null;

  const person = personVideos[0]?.person;
  const focusName = seed?.name ?? person?.name ?? "미분류";
  const cover = personVideos.find(v => v.thumbnailPath);
  const center: MindmapHubNode = {
    id: options.focusId,
    kind: "person",
    label: focusName,
    count: Math.max(personVideos.length, seed?.count ?? 0),
    x: MINDMAP_CENTER.x,
    y: MINDMAP_CENTER.y,
    size: 94,
    photo: seed?.photo ?? (person ? personImageSrc(person) : null),
    coverId: seed?.coverId ?? cover?.id,
    coverPath: seed?.coverPath ?? cover?.thumbnailPath ?? null,
    hasNew: seed?.hasNew,
    matched: hasSearch && matchesSearch(q, focusName),
    dimmed: false,
  };

  // 공통 범용 태그(예: #가수, 전체 영상 80% 이상에 포함)로 한 가지에 몰리는 현상을 막기 위해 세부 태그·곡명으로 우선 분류
  const tagFreq = new Map<string, number>();
  for (const v of personVideos) {
    for (const t of v.tags) {
      if (t && t !== focusName) tagFreq.set(t, (tagFreq.get(t) ?? 0) + 1);
    }
  }
  const dominantTags = new Set<string>();
  if (personVideos.length >= 4) {
    for (const [tag, count] of tagFreq) {
      if (count / personVideos.length >= 0.8) dominantTags.add(tag);
    }
  }

  const branchMap = new Map<string, { kind: "tag" | "song"; label: string; videos: MindmapMediaItem[] }>();
  for (const v of personVideos) {
    const eligibleTags = v.tags.filter(t => t && t !== focusName);
    const specificTags = eligibleTags.filter(t => !dominantTags.has(t));
    if (specificTags.length > 0) {
      const primaryTag = [...specificTags].sort((a, b) => (tagFreq.get(b) ?? 0) - (tagFreq.get(a) ?? 0))[0];
      const key = `tag:${primaryTag}`;
      const existing = branchMap.get(key) ?? { kind: "tag", label: `#${primaryTag}`, videos: [] };
      existing.videos.push(v);
      branchMap.set(key, existing);
    } else {
      const song = featuredMusic(v.title, v.memo).song;
      if (song) {
        const key = `song:${song}`;
        const existing = branchMap.get(key) ?? { kind: "song", label: song, videos: [] };
        existing.videos.push(v);
        branchMap.set(key, existing);
      } else if (eligibleTags.length > 0) {
        const fallbackTag = [...eligibleTags].sort((a, b) => (tagFreq.get(b) ?? 0) - (tagFreq.get(a) ?? 0))[0];
        const key = `tag:${fallbackTag}`;
        const existing = branchMap.get(key) ?? { kind: "tag", label: `#${fallbackTag}`, videos: [] };
        existing.videos.push(v);
        branchMap.set(key, existing);
      } else {
        const key = "song:전체 영상";
        const existing = branchMap.get(key) ?? { kind: "song", label: "전체 영상", videos: [] };
        existing.videos.push(v);
        branchMap.set(key, existing);
      }
    }
  }

  const branchGroups = selectDrilldownGroups(
    [...branchMap.entries()].map(([id, group]) => ({
      id,
      kind: group.kind,
      label: group.label,
      videos: group.videos,
    })),
    maxBranches,
    options.expandedBranchId,
    "기타 영상",
    "song",
  );

  // 공통 태그가 많은 다른 인물(유사 아티스트)을 하단에 점선 연결
  const myTags = new Set(tagFreq.keys());
  const peerBuckets = new Map<string, { id: string; name: string; score: number; count: number; photo?: string | null; coverId?: string; coverPath?: string | null }>();
  for (const seedArtist of options.artists ?? []) {
    if (seedArtist.id === options.focusId) continue;
    peerBuckets.set(seedArtist.id, {
      id: seedArtist.id,
      name: seedArtist.name,
      score: 0,
      count: seedArtist.count,
      photo: seedArtist.photo,
      coverId: seedArtist.coverId,
      coverPath: seedArtist.coverPath,
    });
  }
  for (const v of items) {
    if (!v.person || v.person.id === options.focusId) continue;
    let bucket = peerBuckets.get(v.person.id);
    if (!bucket) {
      bucket = {
        id: v.person.id,
        name: v.person.name,
        score: 0,
        count: 0,
        photo: personImageSrc(v.person),
        coverId: v.thumbnailPath ? v.id : undefined,
        coverPath: v.thumbnailPath ?? null,
      };
      peerBuckets.set(v.person.id, bucket);
    }
    if (!bucket.photo) {
      bucket.photo = personImageSrc(v.person);
    }
    bucket.count++;
    for (const t of v.tags) {
      if (myTags.has(t)) bucket.score += 2;
    }
  }

  const peers: MindmapHubNode[] = [...peerBuckets.values()]
    .filter(p => p.score > 0 || (myTags.size === 0 && p.count > 0))
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .slice(0, 4)
    .map((peer, idx, arr) => {
      const angle = Math.PI * 0.72 - (idx / Math.max(1, arr.length - 1 || 1)) * Math.PI * 0.44;
      const x = Math.round(MINDMAP_CENTER.x + Math.cos(angle) * 355);
      const y = Math.round(MINDMAP_CENTER.y + Math.sin(angle) * 275);
      return {
        id: peer.id,
        kind: "person",
        label: peer.name,
        count: peer.count,
        x,
        y,
        size: 48,
        photo: peer.photo ?? null,
        coverId: peer.coverId,
        coverPath: peer.coverPath ?? null,
        matched: false,
        dimmed: false,
      };
    });

  const { branches, videos, shownCount } = layoutDrilldownBranches(
    branchGroups,
    hasSearch,
    q,
    peers.length > 0,
    { expandedBranchId: options.expandedBranchId, showAll: options.showAll },
  );
  const { width, height, bounds, edges } = finalizeDrilldownLayout(center, branches, videos, peers, hasSearch, q);

  return {
    groupBy: "person",
    width,
    height,
    bounds,
    center,
    branches,
    videos,
    peers,
    edges,
    overflowCount: Math.max(0, personVideos.length - shownCount),
    totalMatchedVideos: personVideos.length,
  };
}

function stepForDirection(dx: number, dy: number): number {
  const cardSpanW = VIDEO_CARD_WIDTH + 22;
  const cardSpanH = VIDEO_CARD_HEIGHT + 22;
  return Math.min(cardSpanW / Math.max(Math.abs(dx), 1e-4), cardSpanH / Math.max(Math.abs(dy), 1e-4));
}

function distributeRoundRobin(capacities: number[], budget: number): number[] {
  const counts = capacities.map(() => 0);
  let left = budget;
  while (left > 0) {
    let allocatedInPass = false;
    for (let i = 0; i < capacities.length && left > 0; i++) {
      if (counts[i] < capacities[i]) {
        counts[i]++;
        left--;
        allocatedInPass = true;
      }
    }
    if (!allocatedInPass) break;
  }
  return counts;
}

function layoutDrilldownBranches(
  groups: Array<{ id: string; kind: "tag" | "person" | "song"; label: string; videos: MindmapMediaItem[] }>,
  hasSearch: boolean,
  q: string,
  hasPeers: boolean,
  options?: { expandedBranchId?: string | null; showAll?: boolean },
) {
  const branches: MindmapBranchNode[] = [];
  const videos: MindmapVideoNode[] = [];
  let shownCount = 0;

  const sortedEntries = groups.map(group => ({
    group,
    sortedVideos: [...group.videos].sort((a, b) => b.viewCount - a.viewCount),
  }));

  const expandedIdx =
    !options?.showAll && options?.expandedBranchId
      ? sortedEntries.findIndex(e => e.group.id === options.expandedBranchId)
      : -1;

  let quotas: number[];
  if (options?.showAll) {
    quotas = distributeRoundRobin(
      sortedEntries.map(e => e.sortedVideos.length),
      MAX_EXPANDED_DRILLDOWN_VIDEOS,
    );
  } else if (expandedIdx >= 0) {
    const expandedTake = Math.min(sortedEntries[expandedIdx].sortedVideos.length, MAX_EXPANDED_DRILLDOWN_VIDEOS);
    const otherEntries = sortedEntries.filter((_, i) => i !== expandedIdx);
    const remainingBudget = Math.min(
      Math.max(0, MAX_EXPANDED_DRILLDOWN_VIDEOS - expandedTake),
      Math.max(otherEntries.length * 2, MAX_TOTAL_DRILLDOWN_VIDEOS - expandedTake),
    );
    const otherQuotas = distributeRoundRobin(
      otherEntries.map(e => e.sortedVideos.length),
      remainingBudget,
    );
    let cursor = 0;
    quotas = sortedEntries.map((_, i) => (i === expandedIdx ? expandedTake : otherQuotas[cursor++]));
  } else {
    quotas = distributeRoundRobin(
      sortedEntries.map(e => e.sortedVideos.length),
      MAX_TOTAL_DRILLDOWN_VIDEOS,
    );
  }

  const planned = sortedEntries
    .map((entry, idx) => ({
      group: entry.group,
      visibleSlice: entry.sortedVideos.slice(0, quotas[idx]),
    }))
    .filter(entry => entry.visibleSlice.length > 0);

  for (const entry of planned) {
    shownCount += entry.visibleSlice.length;
  }

  const weights = planned.map(entry => Math.max(1.25, entry.visibleSlice.length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  const startAngle = hasPeers ? -Math.PI * 1.24 : -Math.PI * 0.5;
  const totalSpan = hasPeers ? Math.PI * 1.48 : Math.PI * 2;
  let accumWeight = 0;

  planned.forEach(({ group, visibleSlice }, bIdx) => {
    const totalBranches = planned.length;
    const w = weights[bIdx];
    const branchAngle =
      totalBranches === 1
        ? -Math.PI / 2
        : startAngle + ((accumWeight + w / 2) / totalWeight) * totalSpan;
    accumWeight += w;

    const n = visibleSlice.length;
    const branchRx = totalBranches <= 3 ? 215 : 245;
    const branchRy = totalBranches <= 3 ? 175 : 200;
    const bx = Math.round(MINDMAP_CENTER.x + Math.cos(branchAngle) * branchRx);
    const by = Math.round(MINDMAP_CENTER.y + Math.sin(branchAngle) * branchRy);
    const branchMatch = hasSearch && matchesSearch(q, group.label);

    branches.push({
      id: group.id,
      kind: group.kind,
      label: group.label,
      count: group.videos.length,
      shownCount: n,
      expanded: Boolean(
        options?.expandedBranchId === group.id ||
        (options?.showAll && n === group.videos.length && group.videos.length > 4),
      ),
      x: bx,
      y: by,
      matched: branchMatch,
    });

    const ux = Math.cos(branchAngle);
    const uy = Math.sin(branchAngle);
    const tx = -uy;
    const ty = ux;
    const stepU = stepForDirection(ux, uy);
    const stepT = stepForDirection(tx, ty);
    const d1 = n > 6 ? 195 : n === 2 ? 185 : 175;
    const cols =
      n <= 1 ? 1 :
      n <= 4 ? 2 :
      n <= 9 ? 3 :
      n <= 16 ? 4 :
      Math.min(6, Math.ceil(Math.sqrt(n)));

    visibleSlice.forEach((media, vIdx) => {
      const row = Math.floor(vIdx / cols);
      const col = vIdx % cols;
      const itemsInRow = Math.min(cols, n - row * cols);
      const dist = d1 + row * stepU;
      const tangent = (col - (itemsInRow - 1) / 2) * 1.08 * stepT;
      const vx = Math.round(bx + ux * dist + tx * tangent);
      const vy = Math.round(by + uy * dist + ty * tangent);
      const videoMatch = hasSearch && (branchMatch || matchesSearch(q, media.title, media.memo, ...media.tags));

      videos.push({
        media,
        branchId: group.id,
        x: vx,
        y: vy,
        matched: videoMatch,
        dimmed: hasSearch && !videoMatch,
      });
    });
  });

  return { branches, videos, shownCount };
}

function finalizeDrilldownLayout(
  center: MindmapHubNode,
  branches: MindmapBranchNode[],
  videos: MindmapVideoNode[],
  peers: MindmapHubNode[],
  hasSearch: boolean,
  q: string,
): { width: number; height: number; bounds: MindmapBounds; edges: MindmapEdge[] } {
  const centerBox: CollisionBox = { id: "center", x: center.x, y: center.y, halfW: 70, halfH: 74, weight: 0 };
  const branchBoxes: CollisionBox[] = branches.map(b => ({ id: b.id, x: b.x, y: b.y, halfW: 78, halfH: 24, weight: 0.25 }));
  const videoBoxes: CollisionBox[] = videos.map(v => ({
    id: v.media.id,
    x: v.x,
    y: v.y,
    halfW: VIDEO_CARD_WIDTH / 2 + 6,
    halfH: VIDEO_CARD_HEIGHT / 2 + 6,
    weight: 1,
  }));
  const peerBoxes: CollisionBox[] = peers.map(p => ({ id: p.id, x: p.x, y: p.y, halfW: 56, halfH: 54, weight: 0.8 }));

  const allBoxes = [centerBox, ...branchBoxes, ...videoBoxes, ...peerBoxes];
  resolveNodeCollisions(allBoxes, MINDMAP_CENTER, 12, Math.min(200, 90 + allBoxes.length * 2));
  const { width, height, bounds } = finalizeGraphBounds(allBoxes, 28);

  center.x = centerBox.x;
  center.y = centerBox.y;
  branchBoxes.forEach((box, idx) => {
    branches[idx].x = box.x;
    branches[idx].y = box.y;
  });
  videoBoxes.forEach((box, idx) => {
    videos[idx].x = box.x;
    videos[idx].y = box.y;
  });
  peerBoxes.forEach((box, idx) => {
    peers[idx].x = box.x;
    peers[idx].y = box.y;
  });

  const branchById = new Map(branches.map(b => [b.id, b]));
  const edges: MindmapEdge[] = [];

  for (const branch of branches) {
    edges.push({
      id: `center->${branch.id}`,
      sourceId: "center",
      targetId: branch.id,
      d: curvedEdgePath(center.x, center.y, branch.x, branch.y, 18),
      kind: "primary",
      dimmed: false,
      highlighted: branch.matched,
    });
  }

  for (const vNode of videos) {
    const branch = branchById.get(vNode.branchId);
    if (!branch) continue;
    const branchMatch = hasSearch && matchesSearch(q, branch.label);
    const videoMatch = vNode.matched || branchMatch;
    edges.push({
      id: `${branch.id}->${vNode.media.id}`,
      sourceId: branch.id,
      targetId: vNode.media.id,
      d: curvedEdgePath(branch.x, branch.y, vNode.x, vNode.y, 12),
      kind: "branch",
      dimmed: hasSearch && !videoMatch,
      highlighted: vNode.matched,
    });
  }

  for (const peer of peers) {
    edges.push({
      id: `peer->${peer.id}`,
      sourceId: center.id,
      targetId: peer.id,
      d: curvedEdgePath(center.x, center.y, peer.x, peer.y, -16),
      kind: "peer",
      dimmed: false,
      highlighted: false,
    });
  }

  return { width, height, bounds, edges };
}
