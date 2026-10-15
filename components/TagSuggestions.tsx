"use client";

import { useMemo } from "react";
import { parseTagInput } from "@/lib/media-form";

// 한 번에 보여줄 추천 태그 수
const MAX_SUGGESTIONS = 8;

interface TagSuggestionsProps {
  /** 쉼표로 구분된 태그 입력값 */
  value: string;
  onChange: (value: string) => void;
  /** 기존 태그 이름 (많이 쓰인 순) */
  tags: string[];
}

/**
 * 태그 입력 자동완성 — 지금 입력 중인 마지막 단어와 일치하는 기존 태그를 칩으로 보여주고,
 * 누르면 그 단어를 태그 이름으로 바꿔 넣는다. 입력이 비어 있으면 자주 쓰는 태그를 추천한다.
 */
export default function TagSuggestions({ value, onChange, tags }: TagSuggestionsProps) {
  const suggestions = useMemo(() => {
    const parts = value.split(",");
    const current = parts[parts.length - 1].trim().toLowerCase();
    const used = new Set(parseTagInput(parts.slice(0, -1).join(",")).map(t => t.toLowerCase()));
    return tags
      .filter(t => !used.has(t.toLowerCase()) && t.toLowerCase() !== current)
      .filter(t => !current || t.toLowerCase().includes(current))
      .slice(0, MAX_SUGGESTIONS);
  }, [value, tags]);

  if (suggestions.length === 0) return null;

  const pick = (tag: string) => {
    const parts = value.split(",").slice(0, -1).map(p => p.trim()).filter(Boolean);
    onChange([...parts, tag].join(", ") + ", ");
  };

  return (
    <div className="tag-suggestions" aria-label="추천 태그">
      <span className="tag-suggestions-label">추천</span>
      {suggestions.map(tag => (
        <button key={tag} type="button" className="chip chip-sm" onClick={() => pick(tag)}>
          #{tag}
        </button>
      ))}
    </div>
  );
}
