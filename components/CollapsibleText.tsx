"use client";

import { useState } from "react";

// 이 정도를 넘으면 처음에는 3줄만 보여 준다 (줄 수·글자 수로 판단해 화면 측정 없이 서버와 같은 결과)
const MAX_LINES = 3;
const MAX_CHARS = 180;

/** 긴 메모는 접어 두고 "더보기"로 펼친다 */
export default function CollapsibleText({ text, className }: { text: string; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.split("\n").length > MAX_LINES || text.length > MAX_CHARS;
  return (
    <div>
      <p className={`${className ?? ""}${isLong && !expanded ? " is-clamped" : ""}`}>{text}</p>
      {isLong && (
        <button type="button" className="text-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
          {expanded ? "접기" : "더보기"}
        </button>
      )}
    </div>
  );
}
