"use client";

import { useId, useMemo, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from "react";
import PersonThumbnail from "@/components/PersonThumbnail";
import type { TaxonomyItem } from "@/lib/use-taxonomy";

type PersonOptionsProps = Omit<ComponentPropsWithoutRef<"input">, "value" | "onChange" | "className"> & {
  value: string;
  onChange: (value: string) => void;
  persons: TaxonomyItem[];
};

export default function PersonOptions({ persons, value, onChange, disabled, ...inputProps }: PersonOptionsProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string>();
  const options = useMemo(() => {
    const query = value.trim().toLowerCase();
    return persons.filter(person => person.name.toLowerCase().includes(query))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"))
      .slice(0, 8);
  }, [persons, value]);
  const expanded = open && !disabled && options.length > 0;
  const active = options.findIndex(person => person.id === activeId);
  const optionId = (index: number) => `${listId}-${index}`;

  function close() {
    setOpen(false);
    setActiveId(undefined);
  }

  function select(person: TaxonomyItem) {
    onChange(person.name);
    close();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && expanded && active >= 0) {
      event.preventDefault();
      select(options[active]);
    } else if (["ArrowDown", "ArrowUp"].includes(event.key) && options.length) {
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? (active + 1) % options.length
        : active <= 0 ? options.length - 1 : active - 1;
      setOpen(true);
      setActiveId(options[next].id);
      requestAnimationFrame(() => document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" }));
    }
  }

  return <div className="person-combobox">
    <input {...inputProps} className="input-field" value={value} autoComplete="off" disabled={disabled}
      role="combobox" aria-autocomplete="list" aria-expanded={expanded}
      aria-controls={expanded ? listId : undefined}
      aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={close}
      onChange={event => { onChange(event.target.value); setActiveId(undefined); setOpen(true); }}
      onKeyDown={handleKeyDown} />
    {expanded && <ul id={listId} className="person-option-list" role="listbox" aria-label="등록된 인물">
      {options.map((person, index) => (
        <li key={person.id} id={optionId(index)} role="option" aria-selected={index === active}
          onMouseDown={event => event.preventDefault()} onClick={() => select(person)}>
          <PersonThumbnail person={person} className="avatar avatar-sm" />
          <span>{person.name}</span>
        </li>
      ))}
    </ul>}
  </div>;
}
