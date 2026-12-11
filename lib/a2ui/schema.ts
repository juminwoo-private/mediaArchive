import { z } from "zod";
import { AccessibilityAttributesSchema, childList, DynamicValueSchema, type ComponentApi } from "@a2ui/web_core/v0_9";
import type { LibraryFilter, SceneMarker, WatchState } from "../media-filter";

export const CURATOR_CATALOG_ID = "https://media-archive.local/a2ui/v0_9/curator-catalog.json";
export const CURATOR_SURFACE_ID = "curator-main";
export const CURATOR_PLAYLIST_MAX_ITEMS = 100;

export type CuratorEngine = "gemini" | "local";
export type CuratorMode = "media" | "lookbook";

export interface CuratorFilterChip {
  id: string;
  label: string;
  active: boolean;
  patch: Partial<LibraryFilter>;
  mode?: CuratorMode;
}

export interface CuratorLookbookProduct {
  id: string;
  category: string;
  brand: string;
  product: string;
  status: string;
}

export interface CuratorLookbookEntry {
  outfitId: string;
  mediaId: string;
  timeSec: number;
  description: string;
  imageUrl: string;
  playAtHref: string;
  products: CuratorLookbookProduct[];
  media: CuratorMediaItem;
  relatedMedia: CuratorMediaItem[];
}

export interface CuratorKpiItem {
  label: string;
  value: string;
  hint?: string;
}

export interface CuratorMediaItem {
  id: string;
  title: string;
  memo?: string | null;
  userId?: string | null;
  isHidden?: boolean;
  isExternal?: boolean;
  thumbnailPath?: string | null;
  sourceUrl?: string | null;
  createdAt: string;
  recordedAt?: string | null;
  viewCount: number;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  isFavorite?: boolean;
  progress?: number;
  watchState?: WatchState;
  person?: { id?: string; name: string; profileImage?: string | null } | null;
  tags?: { tagId: string; tag: { name: string } }[];
  markers?: SceneMarker[];
  _count?: { comments: number };
}

export interface CuratorPlaylistState {
  status: "idle" | "login_required" | "created" | "error";
  suggestedName: string;
  mediaIds: string[];
  createdId?: string;
  createdName?: string;
  addedCount?: number;
  message?: string;
}

export interface CuratorSummaryData {
  prompt: string;
  summary: string;
  engine: CuratorEngine;
  total: number;
  activeLabels: string[];
}

export interface CuratorQuickActions {
  libraryHref: string;
  firstPlayHref?: string;
  randomPlayIds: string[];
  listQuery: string;
}

export const CuratorLayoutApi = {
  name: "CuratorLayout",
  schema: z.object({
    children: childList(),
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const SummaryBannerApi = {
  name: "SummaryBanner",
  schema: z.object({
    data: DynamicValueSchema,
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const KpiStripApi = {
  name: "KpiStrip",
  schema: z.object({
    items: DynamicValueSchema,
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const FilterChipBarApi = {
  name: "FilterChipBar",
  schema: z.object({
    chips: DynamicValueSchema,
    currentFilter: DynamicValueSchema,
    prompt: DynamicValueSchema.optional(),
    mode: DynamicValueSchema.optional(),
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const MediaCardGridApi = {
  name: "MediaCardGrid",
  schema: z.object({
    items: DynamicValueSchema,
    listQuery: DynamicValueSchema,
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const LookbookBundleListApi = {
  name: "LookbookBundleList",
  schema: z.object({
    entries: DynamicValueSchema,
    listQuery: DynamicValueSchema,
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const PlaylistDraftCardApi = {
  name: "PlaylistDraftCard",
  schema: z.object({
    playlist: DynamicValueSchema,
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const QuickActionRowApi = {
  name: "QuickActionRow",
  schema: z.object({
    actions: DynamicValueSchema,
    accessibility: AccessibilityAttributesSchema.optional(),
  }),
} satisfies ComponentApi;

export const CURATOR_COMPONENT_APIS: ComponentApi[] = [
  CuratorLayoutApi,
  SummaryBannerApi,
  KpiStripApi,
  FilterChipBarApi,
  MediaCardGridApi,
  LookbookBundleListApi,
  PlaylistDraftCardApi,
  QuickActionRowApi,
];
