"use client";

import { useRef, useState } from "react";

// 이만큼 움직여야 드래그로 본다 (그보다 작으면 그냥 클릭)
const DRAG_THRESHOLD_PX = 5;

/**
 * 가로 스크롤 목록을 마우스로 끌어 좌우로 넘긴다. 터치는 브라우저 기본 스와이프를 그대로 쓴다.
 * handlers를 목록 요소에 펼쳐 붙이고, dragging일 때 "is-dragging" 클래스를 준다.
 */
export function useDragScroll() {
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  // 끌다가 놓은 직후의 클릭은 카드·인물 선택으로 처리하지 않는다
  const justDragged = useRef(false);
  const [dragging, setDragging] = useState(false);

  const endDrag = () => {
    justDragged.current = Boolean(drag.current?.moved);
    drag.current = null;
    setDragging(false);
  };

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      justDragged.current = false;
      drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft, moved: false };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      if (!d.moved) {
        if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        d.moved = true;
        setDragging(true);
      }
      e.currentTarget.scrollLeft = d.left - dx;
    },
    onPointerUp: endDrag,
    onPointerLeave: endDrag,
    onPointerCancel: endDrag,
    onClickCapture: (e: React.MouseEvent) => {
      if (!justDragged.current) return;
      justDragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    // 썸네일 이미지·링크가 따로 끌려 나오지 않게
    onDragStart: (e: React.DragEvent) => e.preventDefault(),
  };

  return { dragging, handlers };
}
