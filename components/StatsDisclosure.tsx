"use client";

import { useId, useState, type ReactNode } from "react";

export default function StatsDisclosure({ children, className }: {
  children: ReactNode;
  className: string;
}) {
  const id = useId();
  // A native summary can be tapped before React loads. Adopt this exact
  // element's live state on hydration, then follow native keyboard/touch toggles.
  const [open, setOpen] = useState(() => {
    if (typeof document === "undefined") return false;
    const element = document.getElementById(id);
    return element instanceof HTMLDetailsElement && element.open;
  });

  return (
    <details id={id} className={className} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      {children}
    </details>
  );
}
