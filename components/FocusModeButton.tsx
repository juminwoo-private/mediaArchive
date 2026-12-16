"use client";

import Icon from "@/components/Icon";

export default function FocusModeButton({ close }: { close: () => void }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm play-focus-toggle" onClick={() => {
      window.dispatchEvent(new Event("archive:toggle-focus"));
      close();
    }}>
      <Icon name="theater" size={17} />
      <span>집중 감상</span><span>집중 감상 종료</span>
    </button>
  );
}
