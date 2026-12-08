"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Icon from "@/components/Icon";

/** 스크롤이 내려갔을 때만 우하단에 나타나는 미니멀 맨 위로 버튼 */
export default function ScrollToTopButton() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  const hiddenRoute = pathname === "/shorts" || pathname === "/compare";

  useEffect(() => {
    if (hiddenRoute) return;
    const update = () => setVisible(window.scrollY > 480);
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
    };
  }, [hiddenRoute]);

  if (hiddenRoute || !visible) return null;

  const scrollToTop = () => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  return (
    <button
      type="button"
      className="scroll-top-btn"
      onClick={scrollToTop}
      aria-label="맨 위로 이동"
      title="맨 위로"
    >
      <Icon name="arrowUp" size={16} />
    </button>
  );
}
