"use client";

// ─── Shared rich-text formatting for report narrative fields ───
// ONE component reused by every inspection module (Piping / Vessel / Tank ×
// UT Thickness / Weld Scan / DPT / MPT). Structured fields (dates, numbers,
// dropdowns, IDs, measurements) intentionally stay plain.
//
// STORAGE MODEL (backward compatible, no schema change):
//   Rich values are stored in the SAME text columns as
//   "RT1:" + JSON { segs: [{ t, b, i, u, c, h }] } — an ordered list of
//   text runs with bold/italic/underline flags, text colour (c) and
//   highlight background (h). Plain-text values (all existing reports)
//   never carry the "RT1:" prefix and are handled exactly as before, so
//   nothing about old data changes.
//
// SAFETY: no HTML is ever stored or injected. The editor DOM is built ONLY
// from parsed runs, and serialization walks the DOM through a strict
// whitelist (b/i/u/span-with-style/br) extracting text + style flags only.
// Scripts, event handlers and unknown markup cannot survive a round trip.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  ChevronDown,
  Eraser,
  Highlighter,
  Italic,
  Redo2,
  Underline,
  Undo2,
} from "lucide-react";

// ─── Storage helpers ──────────────────────────────────────────────────

export interface RichSeg {
  t: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  c?: string;
  h?: string;
}

const RT_PREFIX = "RT1:";
const MAX_SEG_TEXT = 20000;
const MAX_SEGS = 4000;

function normSegs(raw: unknown): RichSeg[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SEGS) return null;
  const segs: RichSeg[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const o = r as Record<string, unknown>;
    const t = typeof o.t === "string" ? o.t.slice(0, MAX_SEG_TEXT) : "";
    if (!t) continue;
    const seg: RichSeg = { t };
    if (o.b === true) seg.b = true;
    if (o.i === true) seg.i = true;
    if (o.u === true) seg.u = true;
    if (typeof o.c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(o.c)) seg.c = o.c;
    if (typeof o.h === "string" && /^#[0-9a-fA-F]{3,8}$/.test(o.h)) seg.h = o.h;
    segs.push(seg);
  }
  return segs.length ? segs : null;
}

/** Parse a stored value into runs — null when the value is plain text. */
export function parseRich(value: string | null | undefined): RichSeg[] | null {
  if (!value || !value.startsWith(RT_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(RT_PREFIX.length)) as { segs?: unknown };
    return normSegs(parsed?.segs);
  } catch {
    return null;
  }
}

/** Serialize runs into the stored "RT1:" representation. */
export function serializeRich(segs: RichSeg[]): string {
  return `${RT_PREFIX}${JSON.stringify({ segs })}`;
}

/** Plain text of a stored value (rich → concatenated runs; plain → as-is). */
export function richPlainOf(value: string | null | undefined): string {
  const segs = parseRich(value);
  if (segs) return segs.map((s) => s.t).join("");
  return value ?? "";
}

// ─── Palettes ─────────────────────────────────────────────────────────

export interface PaletteItem {
  name: string;
  value: string;
}

export const TEXT_COLOURS: PaletteItem[] = [
  { name: "Black", value: "#000000" },
  { name: "Dark Grey", value: "#374151" },
  { name: "Grey", value: "#6B7280" },
  { name: "Red", value: "#DC2626" },
  { name: "Dark Red", value: "#991B1B" },
  { name: "Green", value: "#16A34A" },
  { name: "Dark Green", value: "#166534" },
  { name: "Blue", value: "#2563EB" },
  { name: "Dark Blue", value: "#1E40AF" },
  { name: "Orange", value: "#EA580C" },
  { name: "Yellow", value: "#EAB308" },
  { name: "Purple", value: "#9333EA" },
  { name: "Brown", value: "#92400E" },
];

export const HIGHLIGHT_COLOURS: PaletteItem[] = [
  { name: "Yellow", value: "#FEF08A" },
  { name: "Green", value: "#BBF7D0" },
  { name: "Red", value: "#FECACA" },
  { name: "Blue", value: "#BFDBFE" },
  { name: "Orange", value: "#FED7AA" },
  { name: "Pink", value: "#FBCFE8" },
  { name: "Purple", value: "#DDD6FE" },
  { name: "Grey", value: "#E5E5E5" },
];

const TRANSPARENT_BG = new Set(["transparent", "rgba(0, 0, 0, 0)"]);

// ─── DOM ↔ runs (strict whitelist) ────────────────────────────────────

interface WalkStyle {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  c?: string;
  h?: string;
}

/**
 * Normalize any CSS colour (named / #hex / rgb() / rgba()) to "#rrggbb"
 * so the stored representation — and the PDF renderer — always see hex.
 * Unrecognized colours are dropped (the run simply stays unstyled).
 */
function toHex(colour: string): string | null {
  const c = colour.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  const m3 = c.match(/^#([0-9a-f]{3})$/);
  if (m3) return `#${m3[1][0]}${m3[1][0]}${m3[1][1]}${m3[1][1]}${m3[1][2]}${m3[1][2]}`;
  const rgb = c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)$/);
  if (rgb) {
    const [, r, g, b] = rgb;
    return `#${Number(r).toString(16).padStart(2, "0")}${Number(g).toString(16).padStart(2, "0")}${Number(b).toString(16).padStart(2, "0")}`;
  }
  return null;
}

function styleDelta(el: HTMLElement, cur: WalkStyle): WalkStyle {
  const next: WalkStyle = { ...cur };
  const tag = el.tagName.toLowerCase();
  if (tag === "b" || tag === "strong") next.b = true;
  if (tag === "i" || tag === "em") next.i = true;
  if (tag === "u") next.u = true;
  if (tag === "span" || tag === "font") {
    const st = el.style;
    if (st.color) {
      const hex = toHex(st.color);
      if (hex) next.c = hex;
    }
    if (st.backgroundColor) {
      const hex = toHex(st.backgroundColor);
      if (hex) next.h = hex;
    }
    if (st.fontWeight === "bold" || st.fontWeight === "700" || st.fontWeight === "800" || st.fontWeight === "900") next.b = true;
    if (st.fontStyle === "italic") next.i = true;
    // execCommand writes text-decoration-line (longhand); the shorthand is
    // only set when our own editor HTML round-trips — check both.
    const deco = `${st.textDecoration || ""} ${st.textDecorationLine || ""}`;
    if (deco.includes("underline")) next.u = true;
    const fc = el.getAttribute("color");
    if (fc) {
      const hex = toHex(fc);
      if (hex) next.c = hex;
    }
  }
  return next;
}

function domToSegsFrom(node: Node, style: WalkStyle, out: RichSeg[], isRoot: boolean, depth: number): void {
  if (depth > 40 || out.length > MAX_SEGS) return;
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = (node.textContent ?? "").replace(/\u00a0/g, " ");
    if (raw) out.push({ t: raw, ...style });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") {
    out.push({ t: "\n", ...style });
    return;
  }
  // Block boundaries → a line break before each block except the first.
  if (!isRoot && (tag === "div" || tag === "p")) out.push({ t: "\n", ...style });
  const childStyle = tag === "script" || tag === "style" ? style : styleDelta(el, style);
  if (tag === "script" || tag === "style") return; // never read hidden markup
  for (const child of Array.from(el.childNodes)) {
    domToSegsFrom(child, childStyle, out, false, depth + 1);
  }
}

/** Serialize the editor DOM into runs (strict whitelist — sanitized). */
export function domToRichSegs(root: HTMLElement): RichSeg[] {
  const out: RichSeg[] = [];
  for (const child of Array.from(root.childNodes)) {
    domToSegsFrom(child, {}, out, true, 0);
  }
  // Merge adjacent runs with identical formatting; drop leading/trailing
  // blank line runs produced by block boundaries.
  const merged: RichSeg[] = [];
  const sameStyle = (a: RichSeg, b: RichSeg) =>
    !!a.b === !!b.b && !!a.i === !!b.i && !!a.u === !!b.u && a.c === b.c && a.h === b.h;
  for (const seg of out) {
    const prev = merged[merged.length - 1];
    if (prev && sameStyle(prev, seg)) prev.t += seg.t;
    else merged.push({ ...seg });
  }
  return merged.filter((s) => s.t.length > 0);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Build safe inner HTML for the editor from parsed runs. */
export function segsToEditorHtml(segs: RichSeg[]): string {
  let html = "";
  for (const seg of segs) {
    const styles: string[] = [];
    if (seg.b) styles.push("font-weight: 700");
    if (seg.i) styles.push("font-style: italic");
    if (seg.u) styles.push("text-decoration: underline");
    if (seg.c) styles.push(`color: ${seg.c}`);
    if (seg.h) styles.push(`background-color: ${seg.h}`);
    const body = escapeHtml(seg.t).replace(/\n/g, "<br>");
    html += styles.length ? `<span style="${styles.join("; ")}">${body}</span>` : body;
  }
  return html;
}

// ─── Floating formatting toolbar ──────────────────────────────────────

type PaletteKind = "text" | "highlight" | null;

function ToolbarButton({
  onMouseDown,
  title,
  active,
  children,
  accent,
}: {
  onMouseDown: (e: React.MouseEvent) => void;
  title: string;
  active?: boolean;
  children: React.ReactNode;
  accent?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onMouseDown={onMouseDown}
      className={`relative flex h-7 min-w-7 items-center justify-center rounded px-1.5 text-zinc-700 hover:bg-zinc-100 ${
        active ? "bg-zinc-100" : ""
      }`}
    >
      {children}
      {accent ? (
        <span
          aria-hidden
          className="absolute bottom-0.5 left-1/2 h-[3px] w-4 -translate-x-1/2 rounded-full"
          style={{ backgroundColor: accent }}
        />
      ) : null}
    </button>
  );
}

// ─── RichTextArea ─────────────────────────────────────────────────────

export interface RichTextAreaProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
  id?: string;
  /** Narrative report fields default to justified text (client layout);
      the alignment buttons can still override per paragraph. */
  defaultJustify?: boolean;
  /** Show the align left / center / right buttons in the toolbar. */
  showAlignButtons?: boolean;
}

export function RichTextArea({
  value,
  onChange,
  placeholder,
  rows = 3,
  className,
  id,
  defaultJustify = false,
  showAlignButtons = false,
}: RichTextAreaProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastEmitted = useRef<string>("");
  const [toolbarPos, setToolbarPos] = useState<{ x: number; y: number } | null>(null);
  const [palette, setPalette] = useState<PaletteKind>(null);
  const [lastTextColour, setLastTextColour] = useState<string>("#DC2626");
  const [lastHighlight, setLastHighlight] = useState<string>("#FEF08A");
  // Derived from the prop — no effect-state mirroring (keeps renders calm);
  // typing flows through onChange → parent state → prop, so this tracks.
  const isEmpty = richPlainOf(value ?? "").trim() === "";

  // External value → editor DOM. Only rewrite when the incoming value is
  // not what this editor last emitted (keeps the caret stable while typing).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const incoming = value ?? "";
    if (incoming !== lastEmitted.current) {
      const segs = parseRich(incoming);
      el.innerHTML = segs ? segsToEditorHtml(segs) : escapeHtml(incoming).replace(/\n/g, "<br>");
      lastEmitted.current = incoming;
    }
  }, [value]);


  const emitChange = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const segs = domToRichSegs(el);
    const out = segs.length ? serializeRich(segs) : "";
    lastEmitted.current = out;
    onChange(out);
  }, [onChange]);

  const exec = useCallback(
    (cmd: string, val?: string) => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      document.execCommand("styleWithCSS", false, "true");
      document.execCommand(cmd, false, val);
      emitChange();
    },
    [emitChange],
  );

  // Floating toolbar positioning — mouse AND keyboard selections both
  // fire document selectionchange. Only editable rich-text areas trigger
  // it (the selection must be inside this contentEditable and collapsed-
  // free); dropdowns / buttons / plain inputs never match.
  useEffect(() => {
    const onSelChange = () => {
      const el = editorRef.current;
      if (!el) return setToolbarPos(null);
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) {
        setToolbarPos(null);
        setPalette(null);
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return setToolbarPos(null);
      const top = rect.top - 44;
      setToolbarPos({
        x: Math.max(8, Math.min(rect.left + rect.width / 2 - 130, window.innerWidth - 272)),
        y: top > 8 ? top : rect.bottom + 8,
      });
    };
    document.addEventListener("selectionchange", onSelChange);
    return () => document.removeEventListener("selectionchange", onSelChange);
  }, []);

  const applyTextColour = (colour: string) => {
    setLastTextColour(colour);
    setPalette(null);
    exec("foreColor", colour);
  };

  const applyHighlight = (colour: string | null) => {
    if (colour) setLastHighlight(colour);
    setPalette(null);
    exec("hiliteColor", colour ?? "transparent");
  };

  const clearFormatting = () => {
    exec("removeFormat");
    // removeFormat clears bold/italic/underline/colour; strip any residual
    // highlight spans explicitly.
    exec("hiliteColor", "transparent");
    setPalette(null);
  };

  const openPalette = (kind: Exclude<PaletteKind, null>) => {
    setPalette((p) => (p === kind ? null : kind));
  };

  const paletteItems = palette === "text" ? TEXT_COLOURS : HIGHLIGHT_COLOURS;

  return (
    <div className={`relative ${className ?? ""}`}>
      <div
        id={id}
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        data-richtext="true"
        onInput={emitChange}
        onBlur={() => window.setTimeout(() => setPalette(null), 120)}
        className="w-full whitespace-pre-wrap break-words rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        style={{ minHeight: `${rows * 1.5}rem`, textAlign: defaultJustify ? "justify" : undefined }}
      />
      {isEmpty && placeholder ? (
        <div className="pointer-events-none absolute left-3 top-2 select-none text-sm text-muted-foreground">
          {placeholder}
        </div>
      ) : null}

      {toolbarPos ? (
        <div
          className="fixed z-50 flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-white p-1 shadow-lg"
          style={{ left: toolbarPos.x, top: toolbarPos.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <ToolbarButton title="Bold (Ctrl+B)" onMouseDown={() => exec("bold")}>
            <Bold className="h-3.5 w-3.5" strokeWidth={3} />
          </ToolbarButton>
          <ToolbarButton title="Italic (Ctrl+I)" onMouseDown={() => exec("italic")}>
            <Italic className="h-3.5 w-3.5" />
          </ToolbarButton>
          <ToolbarButton title="Underline (Ctrl+U)" onMouseDown={() => exec("underline")}>
            <Underline className="h-3.5 w-3.5" />
          </ToolbarButton>
          {showAlignButtons ? (
            <>
              <span className="mx-0.5 h-5 w-px bg-zinc-200" />
              <ToolbarButton title="Align left" onMouseDown={() => exec("justifyLeft")}>
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton title="Align center" onMouseDown={() => exec("justifyCenter")}>
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton title="Justify" onMouseDown={() => exec("justifyFull")}>
                <AlignRight className="h-3.5 w-3.5" />
              </ToolbarButton>
            </>
          ) : null}
          <span className="mx-0.5 h-5 w-px bg-zinc-200" />
          <div className="relative">
            <ToolbarButton title="Text colour" onMouseDown={() => openPalette("text")} accent={lastTextColour}>
              <span className="flex items-center">
                <Baseline className="h-3.5 w-3.5" style={{ color: lastTextColour }} />
                <ChevronDown className="h-3 w-3 text-zinc-500" />
              </span>
            </ToolbarButton>
          </div>
          <div className="relative">
            <ToolbarButton title="Highlight colour" onMouseDown={() => openPalette("highlight")} accent={lastHighlight}>
              <span className="flex items-center">
                <Highlighter className="h-3.5 w-3.5" style={{ color: "#CA8A04" }} />
                <ChevronDown className="h-3 w-3 text-zinc-500" />
              </span>
            </ToolbarButton>
          </div>
          <ToolbarButton title="Clear formatting" onMouseDown={clearFormatting}>
            <Eraser className="h-3.5 w-3.5" />
          </ToolbarButton>
          <span className="mx-0.5 h-5 w-px bg-zinc-200" />
          <ToolbarButton title="Undo (Ctrl+Z)" onMouseDown={() => exec("undo")}>
            <Undo2 className="h-3.5 w-3.5" />
          </ToolbarButton>
          <ToolbarButton title="Redo (Ctrl+Y)" onMouseDown={() => exec("redo")}>
            <Redo2 className="h-3.5 w-3.5" />
          </ToolbarButton>

          {palette ? (
            <div className="absolute left-0 top-9 z-50 w-[248px] rounded-lg border border-zinc-200 bg-white p-2 shadow-xl">
              <div className="mb-1.5 flex flex-wrap gap-1.5">
                {paletteItems.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    title={item.name}
                    aria-label={`${palette === "text" ? "Text colour" : "Highlight"} ${item.name}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (palette === "text") applyTextColour(item.value);
                      else applyHighlight(item.value);
                    }}
                    className="h-6 w-6 rounded border border-zinc-300 transition hover:scale-110"
                    style={{ backgroundColor: item.value }}
                  />
                ))}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-zinc-100 pt-1.5">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 hover:text-zinc-900">
                  <input
                    type="color"
                    className="h-5 w-5 cursor-pointer rounded border border-zinc-300 bg-white p-0"
                    onChange={(e) =>
                      palette === "text" ? applyTextColour(e.target.value) : applyHighlight(e.target.value)
                    }
                  />
                  Custom…
                </label>
                {palette === "highlight" ? (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyHighlight(null);
                    }}
                    className="text-xs text-zinc-600 underline hover:text-zinc-900"
                  >
                    Remove highlight
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ─── RichTextDisplay (preview / read-only rendering) ──────────────────

export function RichTextDisplay({
  value,
  className,
  defaultJustify = false,
}: {
  value: string;
  className?: string;
  /** Mirror the editor's justified narrative layout (preview parity). */
  defaultJustify?: boolean;
}) {
  const segs = useMemo(() => parseRich(value), [value]);
  if (!segs) {
    // Plain text — render exactly like the previous plain rendering.
    return <span className={`whitespace-pre-wrap ${className ?? ""}`} style={defaultJustify ? { textAlign: "justify" } : undefined}>{value}</span>;
  }
  return (
    <span
      className={`whitespace-pre-wrap ${className ?? ""}`}
      style={defaultJustify ? { textAlign: "justify" } : undefined}
    >
      {segs.map((seg, idx) => {
        const style: React.CSSProperties = {};
        if (seg.b) style.fontWeight = 700;
        if (seg.i) style.fontStyle = "italic";
        if (seg.u) style.textDecoration = "underline";
        if (seg.c) style.color = seg.c;
        if (seg.h) style.backgroundColor = seg.h;
        return (
          <span key={idx} style={style}>
            {seg.t}
          </span>
        );
      })}
    </span>
  );
}
