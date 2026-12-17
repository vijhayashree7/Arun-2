"use client";

// Autocomplete input backed by previously SAVED report data.
//
// Renders a standard text input; while the user types it queries
// /api/report-suggestions for the values other reports already stored for
// the same field (`field` is a key of SUGGESTION_FIELDS) and offers them in
// a dropdown below the input. Selecting a suggestion fills the input, which
// stays fully editable (the user can adjust the filled value or ignore the
// suggestions and type something completely new — new values simply become
// part of future suggestions once their report is saved).
//
// Keyboard: ↑ / ↓ move, Enter selects, Esc closes. Suggestions refresh
// dynamically on every keystroke (debounced).

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export interface SuggestInputProps {
  /** Registry key from src/lib/domain/report-suggestion-fields.ts. Absent
      or unregistered keys render a plain input (no suggestion queries). */
  field?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  id?: string;
  className?: string;
  type?: string;
}

export function SuggestInput({
  field,
  value,
  onChange,
  onBlur,
  placeholder,
  disabled,
  readOnly,
  id,
  className,
  type = "text",
}: SuggestInputProps) {
  const canSuggest = !!field;
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFetched = useRef("");

  const load = (q: string) => {
    if (!canSuggest) return;
    const key = `${field}|${q}`;
    if (lastFetched.current === key) return;
    lastFetched.current = key;
    apiFetch<{ suggestions: string[] }>(
      `/api/report-suggestions?field=${encodeURIComponent(field)}&q=${encodeURIComponent(q)}`,
    )
      .then((r) => {
        setItems(r.suggestions ?? []);
        setActive(0);
        setOpen((r.suggestions ?? []).length > 0);
      })
      .catch(() => {
        setItems([]);
        setOpen(false);
      });
  };

  const scheduleLoad = (q: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => load(q), 220);
  };

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  // close on outside click
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    inputRef.current?.focus();
  };

  return (
    <div ref={wrapRef} className="relative">
      <Input
        ref={inputRef}
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        className={cn(className)}
        onChange={(e) => {
          onChange(e.target.value);
          if (!readOnly && !disabled) scheduleLoad(e.target.value);
        }}
        onFocus={() => {
          if (readOnly || disabled) return;
          load(value);
        }}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (disabled || readOnly) return;
          if (e.key === "ArrowDown") {
            if (!open) load(value);
            else {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, items.length - 1));
            }
          } else if (e.key === "ArrowUp" && open) {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && open && items.length > 0) {
            e.preventDefault();
            pick(items[active] ?? value);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && !disabled && !readOnly && items.length > 0 && (
        <ul
          className="absolute z-50 mt-1 max-h-44 w-full overflow-y-auto rounded-md border border-zinc-200 bg-white py-1 shadow-lg"
          role="listbox"
        >
          {items.map((s, i) => (
            <li key={s}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                className={cn(
                  "w-full truncate px-3 py-1.5 text-left text-sm hover:bg-zinc-100",
                  i === active && "bg-zinc-100 font-medium",
                )}
                // onMouseDown (not onClick) so the input keeps focus and the
                // selection lands before the native blur
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(s);
                }}
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
