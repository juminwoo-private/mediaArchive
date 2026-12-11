"use client";

import { useEffect, useMemo, useState } from "react";

export interface TaxonomyItem {
  id: string;
  name: string;
  count: number;
  photo?: string | null;
  thumbnail?: string | null;
}

export interface Taxonomy {
  persons: TaxonomyItem[];
  tags: TaxonomyItem[];
}

const EMPTY: Taxonomy = { persons: [], tags: [] };

/**
 * 인물·태그 목록(자동완성용). 화면 여러 곳에서 써도 요청은 한 번만 하도록 공유하고,
 * reload()로 분류 관리 화면처럼 바뀐 뒤 다시 불러온다.
 */
let cached: Promise<Taxonomy> | null = null;

function fetchTaxonomy(withImages: boolean): Promise<Taxonomy> {
  if (withImages) {
    return fetch("/api/taxonomy?images=1", { cache: "no-store" })
      .then(res => res.ok ? res.json() : EMPTY).catch(() => EMPTY);
  }
  cached ??= fetch("/api/taxonomy")
    .then(res => (res.ok ? res.json() : EMPTY))
    .catch(() => {
      cached = null;
      return EMPTY;
    });
  return cached;
}

export function useTaxonomy({ withImages = false } = {}) {
  const [data, setData] = useState<Taxonomy>(EMPTY);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchTaxonomy(withImages).then(result => {
      if (alive) {
        setData(result);
        setLoaded(true);
      }
    });
    return () => { alive = false; };
  }, [withImages]);

  const reload = async () => {
    cached = null;
    const result = await fetchTaxonomy(withImages);
    setData(result);
    setLoaded(true);
  };

  // 자동완성은 많이 쓰인 이름부터 제안
  const personNames = useMemo(() => byUsage(data.persons), [data.persons]);
  const tagNames = useMemo(() => byUsage(data.tags), [data.tags]);

  return { ...data, personNames, tagNames, loaded, reload };
}

const byUsage = (items: TaxonomyItem[]) =>
  [...items].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko")).map(i => i.name);
