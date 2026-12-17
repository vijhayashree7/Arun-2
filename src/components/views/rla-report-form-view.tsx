"use client";

// ─── RLA report form view ───
// Fifth main category (Remaining Life Assessment). Independent editor for
// the RLA FIRST PAGE: Step-1 creation (client / report number / location)
// and then the first-page editor — main image manager, three-column
// sign-off, save, and PDF export. The report information table is
// deliberately NOT part of the RLA first page.
import { ClickableSteps } from "@/components/step-indicator";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ImagePlus,
  Loader2,
  Minus,
  PenTool,
  Plus,
  RefreshCcw,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SuggestInput } from "@/components/ui/suggest-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { toast } from "sonner";
import { RichTextArea, RichTextDisplay, parseRich, richPlainOf } from "@/components/rich-text";
import {
  defaultDrawing,
  defaultRlaFormState,
  defaultRlaTechRows,
  defaultRefStandards,
  defaultScopeRows,
  normalizeRlaFormState,
  rlaWizardPages,
  buildRlaSectionPlan,
  utAverage,
  RLA_BODY_TITLES,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  RLA_SECTION_TITLES,
  RLA_TECH_CATEGORIES,
  RLA_TECH_CATEGORY_LABELS,
  renumberRlaDrawings,
  type RlaCalcKey,
  type RlaDrawing,
  type RlaFormState,
  type RlaHardnessReading,
  type RlaParamRow,
  type RlaPhoto,
  type RlaRefStdRow,
  type RlaScopeRow,
  type RlaSignatory,
  type RlaTechRow,
  type RlaUploadKind,
  type RlaUtReading,
} from "@/lib/rla-form";
import {
  computeRla,
  derivedRlaIntervals,
  fmt,
  RLA_HEAD_LABEL,
  RLA_HEAD_TYPES,
  RLA_PRESSURE_UNITS,
  RLA_DIAMETER_UNITS,
  RLA_THICKNESS_UNITS,
  type RlaCalcInput,
  type RlaNozzleInput,
  type RlaLengthUnit,
  type RlaThicknessReadings,
} from "@/lib/rla-calculations";

interface RlaReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  clientId: string;
  location?: string | null;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  formState: string | null;
  reviewComments?: string | null;
  client?: { id: string; name: string };
}

interface ClientItem { id: string; name: string }

const SIGNATORY_KEYS = ["inspectedBy", "reviewedBy", "approvedBy"] as const;
const SIGNATORY_LABELS: Record<(typeof SIGNATORY_KEYS)[number], string> = {
  inspectedBy: "Inspected By",
  reviewedBy: "Reviewed By",
  approvedBy: "Approved By",
};
const SIGNATORY_KINDS: Record<(typeof SIGNATORY_KEYS)[number], RlaUploadKind> = {
  inspectedBy: "sig-inspected",
  reviewedBy: "sig-reviewed",
  approvedBy: "sig-approved",
};

// ── Automatic nozzle section (client request) ──
// The nozzle sections must show a complete Nozzle Details and Design Data
// entry immediately when opened — no "Add Nozzle" click required, exactly
// like the Shell and Dish End calculation sections. When the report has no
// nozzle records yet, the sections render one DEFAULT row (below). It
// materializes into a real, persisted record on the FIRST edit, so merely
// opening or refreshing the report never creates nozzle records, and
// existing nozzle records are always loaded and preserved as-is.
const VIRTUAL_NOZZLE_ID = "nozzle-default-row";

function emptyNozzleRow(id: string, label: string): RlaNozzleInput {
  return {
    id,
    label,
    odMm: "",
    designThickness: "",
    tb3: "",
    tb2: "0",
    readings: { tInitial: "", tPrevious: "", tActual: "", intervalLt: "", intervalSt: "" },
  };
}

function parseFormState(raw: string | null): RlaFormState {
  if (!raw) return defaultRlaFormState();
  try {
    // The shared normalizer (rla-form.ts) is the SINGLE parse path — the
    // editor, the PDF and the Word export all see exactly the same merged
    // state, including the corrected body sections and the older reports
    // that predate them (every section loads enabled with its defaults, so
    // no existing report data or uploaded file is ever touched).
    return normalizeRlaFormState("RLA_FIRST_PAGE", JSON.parse(raw)) ?? defaultRlaFormState();
  } catch {
    return defaultRlaFormState();
  }
}

/** Small − control beside every optional RLA section heading. Removing a
    section only clears its `enabled` flag — entered data is preserved and
    the section can be restored from the "Removed sections" panel. Excluded
    sections never appear in the exported PDF. */
function RemoveSectionButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 w-7 shrink-0 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
      title={`Remove "${label}" from the report — its content is kept and can be restored`}
      aria-label={`Remove section ${label}`}
      onClick={onClick}
    >
      <Minus className="h-4 w-4" />
    </Button>
  );
}

// ─── Calculation display helpers (page 4) ──────────────────────────────
// The breakdown table prints the symbolic formula, the substitution with the
// real inputs and the result for every step, so an inspector can verify each
// number — the same table the PDF renders from the same engine output.

function CalcStepsTable({
  steps,
  dp = 2,
}: {
  steps: Array<{ label: string; formula: string; substitution: string; value: number | null; unit: string; reference: string }>;
  /** Maximum two decimals for every displayed value (client request) — the
      engine keeps full internal precision. */
  dp?: number;
}) {
  if (!steps.length) return null;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[640px] border-collapse text-xs">
        <thead>
          <tr className="bg-zinc-100 text-left">
            <th className="border border-zinc-300 px-2 py-1.5">Step</th>
            <th className="border border-zinc-300 px-2 py-1.5">Formula</th>
            <th className="border border-zinc-300 px-2 py-1.5">Substitution</th>
            <th className="border border-zinc-300 px-2 py-1.5 text-right">Value</th>
            <th className="border border-zinc-300 px-2 py-1.5">Reference</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((st, i) => (
            <tr key={i} className={st.value !== null && st.value !== undefined ? "" : "text-zinc-500"}>
              <td className="border border-zinc-300 px-2 py-1.5 font-medium">{st.label}</td>
              <td className="border border-zinc-300 px-2 py-1.5 font-mono text-[11px]">{st.formula}</td>
              <td className="border border-zinc-300 px-2 py-1.5 font-mono text-[11px]">{st.substitution}</td>
              <td className="border border-zinc-300 px-2 py-1.5 text-right font-semibold tabular-nums whitespace-nowrap">
                {fmt(st.value, dp)} <span className="font-normal text-zinc-500">{st.unit}</span>
              </td>
              <td className="border border-zinc-300 px-2 py-1.5 text-zinc-600">{st.reference}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NumField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  className,
  tone,
  title,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  /** pale = user input — subtle yellow highlight, editor only (never in
      the PDF or Word export); linked = auto-populated from another field
      (subtle blue, read-only). Calculated fields stay neutral grey. */
  tone?: "pale" | "linked";
  title?: string;
}) {
  const toneCls =
    tone === "linked"
      ? "border-sky-300 bg-[#EAF3FB]"
      : tone === "pale"
        ? "border-amber-300 bg-[#FCF7E3]"
        : "";
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs">{label}</Label>
      <Input
        inputMode="decimal"
        className={toneCls}
        value={value}
        disabled={disabled || tone === "linked"}
        placeholder={placeholder}
        title={title}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const RLA_MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
/** "2034-11" → "November 2034" (client-requested display, day not shown). */
function fmtMonthYearLabel(ym: string): string {
  const m = ym.trim().match(/^(\d{4})-(\d{2})$/);
  return m ? `${RLA_MONTHS[Number(m[2]) - 1]} ${m[1]}` : ym;
}

function ReadingsGrid({
  readings,
  onChange,
  disabled,
  linkedInitial,
}: {
  readings: RlaThicknessReadings;
  onChange: (patch: Partial<RlaThicknessReadings>) => void;
  disabled?: boolean;
  /** Shell only (client request): t initial auto-follows the shell design
      thickness — never entered twice. Dish/nozzle keep manual t initial. */
  linkedInitial?: boolean;
}) {
  // Intervals derived from the inspection dates (client request: the rates
  // are calculated using the respective inspection dates). When a valid
  // date pair drives an interval it is shown read-only (linked blue); the
  // manually typed value is only editable when no dates are present.
  const derived = derivedRlaIntervals(readings);
  const dateCls = "border-amber-300 bg-[#FCF7E3]";
  const dateField = (key: "dateInitial" | "datePrevious" | "dateCurrent", label: string, title: string) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        type="date"
        className={`h-8 text-xs ${dateCls}`}
        value={readings[key] ?? ""}
        disabled={disabled}
        title={title}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </div>
  );
  const intervalField = (key: "intervalLt" | "intervalSt", label: string, derivedValue: number | null) => {
    const fromDates = derivedValue !== null;
    return (
      <div className="space-y-1">
        <Label className="text-xs">{label}</Label>
        <Input
          inputMode="decimal"
          className={`h-8 text-xs ${fromDates ? "border-sky-300 bg-[#EAF3FB]" : "border-amber-300 bg-[#FCF7E3]"}`}
          value={fromDates ? derivedValue.toFixed(2) : readings[key]}
          disabled={disabled || fromDates}
          title={fromDates
            ? "Derived automatically from the inspection dates — clear a date to type the interval manually"
            : undefined}
          placeholder="e.g. 6"
          onChange={(e) => onChange({ [key]: e.target.value })}
        />
      </div>
    );
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
      <NumField
        label="t initial (mm)"
        value={readings.tInitial}
        disabled={disabled}
        tone={linkedInitial ? "linked" : "pale"}
        title={linkedInitial ? "Automatically linked to the shell design thickness" : undefined}
        onChange={(v) => onChange({ tInitial: v })}
      />
      <NumField label="t previous (mm)" value={readings.tPrevious} disabled={disabled} tone="pale"
        onChange={(v) => onChange({ tPrevious: v })} />
      <NumField label="t actual (mm)" value={readings.tActual} disabled={disabled} tone="pale"
        onChange={(v) => onChange({ tActual: v })} />
      {intervalField("intervalLt", "Interval LT (yr)", derived.lt)}
      {intervalField("intervalSt", "Interval ST (yr)", derived.st)}
      {dateField("dateInitial", "Initial inspection date", "Date of the t initial measurement — drives the long-term interval")}
      {dateField("datePrevious", "Previous inspection date", "Date of the t previous measurement — drives the short-term interval")}
      {dateField("dateCurrent", "Current inspection date", "Date of the t actual measurement — shared by both intervals")}
    </div>
  );
}

function RatesSummary({
  result,
  dp = 2,
}: {
  result: { rateLt: number | null; rateSt: number | null; rate: number | null; remainingLife: number | null; halfLife: number | null };
  /** Maximum two decimals for every derived value (client request) — the
      full internal precision stays in the engine. */
  dp?: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {[
        { l: "CR long-term", v: result.rateLt, u: "mm/yr" },
        { l: "CR short-term", v: result.rateSt, u: "mm/yr" },
        { l: "CR governing", v: result.rate, u: "mm/yr" },
        { l: "Full remaining life", v: result.remainingLife, u: "yr" },
        { l: "½ remaining life", v: result.halfLife, u: "yr" },
      ].map((it) => (
        <div key={it.l} className="rounded-md border bg-zinc-50 px-2.5 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{it.l}</p>
          <p className="text-sm font-bold tabular-nums">{fmt(it.v, dp)} <span className="text-[10px] font-normal text-zinc-500">{it.u}</span></p>
        </div>
      ))}
    </div>
  );
}

// ─── Editors for the corrected report body (sections 1–3) ─────────────────

/** 2 Equipment Technical Data — banded parameter table. Units are FIXED
    (part of the field format, never typed); DATE rows use date inputs. */
function TechDataEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaTechRow[];
  disabled?: boolean;
  onChange: (rows: RlaTechRow[]) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[640px] border-collapse text-xs">
        <thead>
          <tr className="bg-zinc-100 text-left">
            <th className="w-[42%] border border-zinc-300 px-2 py-1.5">Parameter</th>
            <th className="border border-zinc-300 px-2 py-1.5">Value</th>
          </tr>
        </thead>
        <tbody>
          {RLA_TECH_CATEGORIES.map((cat) => {
            const catRows = rows.filter((r) => r.category === cat);
            if (!catRows.length) return null;
            return (
              <Fragment key={cat}>
                <tr className="bg-zinc-50">
                  <td colSpan={2} className="border border-zinc-300 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide text-zinc-600">
                    {RLA_TECH_CATEGORY_LABELS[cat]}
                  </td>
                </tr>
                {catRows.map((r) => (
                  <tr key={r.id}>
                    <td className="border border-zinc-300 px-2 py-1.5 font-medium">{r.label}</td>
                    <td className="border border-zinc-300 px-1.5 py-1">
                      <div className="flex items-center gap-1.5">
                        <Input
                          type={cat === "DATE" ? "date" : "text"}
                          className="h-7 text-xs"
                          value={r.value}
                          disabled={disabled}
                          placeholder={cat === "DATE" ? "" : "Enter value"}
                          onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, value: e.target.value } : x)))}
                        />
                        {r.unit && (
                          <span className="shrink-0 text-[11px] font-semibold text-zinc-500" title="Fixed unit — part of the field format">
                            {r.unit}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 2.1 Reference Standard — S.No is always the position (auto-numbered);
    deleted entries move to the restore tray; "Restore standard set" puts
    back the approved defaults. */
function RefStandardsEditor({
  rows,
  removed,
  disabled,
  onChange,
}: {
  rows: RlaRefStdRow[];
  removed: RlaRefStdRow[];
  disabled?: boolean;
  onChange: (next: { rows: RlaRefStdRow[]; removed: RlaRefStdRow[] }) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[680px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-12 border border-zinc-300 px-2 py-1.5">S.No</th>
              <th className="w-[30%] border border-zinc-300 px-2 py-1.5">Standard / Code</th>
              <th className="border border-zinc-300 px-2 py-1.5">Description</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.code} disabled={disabled}
                    onChange={(e) => onChange({ rows: rows.map((x) => (x.id === r.id ? { ...x, code: e.target.value } : x)), removed })} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.description} disabled={disabled}
                    onChange={(e) => onChange({ rows: rows.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)), removed })} />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Delete this entry — it can be restored below"
                    onClick={() => onChange({ rows: rows.filter((x) => x.id !== r.id), removed: [...removed, r] })}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="outline" disabled={disabled}
          onClick={() => onChange({ rows: [...rows, { id: `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, code: "", description: "" }], removed })}>
          <Plus className="mr-1.5 h-4 w-4" /> Add Standard
        </Button>
        <Button size="sm" variant="outline" disabled={disabled}
          title="Put the approved standard reference set back"
          onClick={() => onChange({ rows: defaultRefStandards(), removed })}>
          <RefreshCcw className="mr-1.5 h-4 w-4" /> Restore standard set
        </Button>
      </div>
      {removed.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5">
          <p className="mb-1.5 text-xs font-semibold text-amber-800">Deleted entries — restore any of them:</p>
          <div className="flex flex-wrap gap-2">
            {removed.map((r) => (
              <Button key={r.id} size="sm" variant="outline" className="h-7 text-xs" disabled={disabled}
                onClick={() => onChange({ rows: [...rows, r], removed: removed.filter((x) => x.id !== r.id) })}>
                <Plus className="mr-1 h-3 w-3" /> Restore &ldquo;{r.code || "entry"}&rdquo;
              </Button>
            ))}
          </div>
        </div>
      )}
      <p className="text-[10px] text-zinc-500">S.No renumbers automatically after every add or delete.</p>
    </div>
  );
}

/** 2.2 Scope of Inspection — editable description + Inspection Type / Purpose
    table (the approved rows stay editable; extra rows can be added). */
function ScopeEditor({
  text,
  rows,
  disabled,
  onText,
  onRows,
}: {
  text: string;
  rows: RlaScopeRow[];
  disabled?: boolean;
  onText: (v: string) => void;
  onRows: (rows: RlaScopeRow[]) => void;
}) {
  return (
    <div className="space-y-3">
      {disabled ? (
        <div className="min-h-[90px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
          <RichTextDisplay value={text} defaultJustify />
        </div>
      ) : (
        <RichTextArea value={text} onChange={onText} rows={6} defaultJustify
          placeholder="Type the scope description here — objectives, equipment boundaries, methods and limitations (formatting toolbar available)" />
      )}
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-[32%] border border-zinc-300 px-2 py-1.5">Inspection Type</th>
              <th className="border border-zinc-300 px-2 py-1.5">Purpose</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.inspectionType} disabled={disabled}
                    onChange={(e) => onRows(rows.map((x) => (x.id === r.id ? { ...x, inspectionType: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.purpose} disabled={disabled}
                    onChange={(e) => onRows(rows.map((x) => (x.id === r.id ? { ...x, purpose: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled || rows.length <= 1}
                    title="Remove this row"
                    onClick={() => onRows(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onRows([...rows, { id: `sc${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, inspectionType: "", purpose: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Row
          </Button>
        </div>
      )}
    </div>
  );
}

/** Parameter | Value rows (3.2.1 / 3.3.1 / 3.4.1 / 3.5.1 / 3.6.1). */
function ParamsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaParamRow[];
  disabled?: boolean;
  onChange: (rows: RlaParamRow[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[560px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-[40%] border border-zinc-300 px-2 py-1.5">Parameter</th>
              <th className="border border-zinc-300 px-2 py-1.5">Value</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.parameter} disabled={disabled}
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, parameter: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.value} disabled={disabled} placeholder="Enter value"
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, value: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `pr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, parameter: "", value: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Parameter
          </Button>
        </div>
      )}
    </div>
  );
}

/** UT thickness readings — Avg. (mm) is computed from R1–R3, never typed. */
function UtReadingsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaUtReading[];
  disabled?: boolean;
  onChange: (rows: RlaUtReading[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[720px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-10 border border-zinc-300 px-2 py-1.5">Sl.</th>
              <th className="border border-zinc-300 px-2 py-1.5">Component</th>
              <th className="border border-zinc-300 px-2 py-1.5">Location</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">R1 (mm)</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">R2 (mm)</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">R3 (mm)</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">Avg. (mm)</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                {(["component", "location", "r1", "r2", "r3"] as const).map((f) => (
                  <td key={f} className="border border-zinc-300 px-1 py-1">
                    <Input className="h-7 text-xs" value={r[f]} disabled={disabled}
                      onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, [f]: e.target.value } : x)))} />
                  </td>
                ))}
                <td className="border border-zinc-300 px-2 py-1 text-center font-semibold tabular-nums">
                  {utAverage(r) || <span className="text-zinc-400">—</span>}
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `utr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, component: "", location: "", r1: "", r2: "", r3: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Reading
          </Button>
        </div>
      )}
      <p className="text-[10px] text-zinc-500">Avg. (mm) is computed automatically from the provided R1–R3 readings.</p>
    </div>
  );
}

/** Weld-scan details — the approved Item | Description layout. */
function WeldDetailsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: Array<{ id: string; item: string; description: string }>;
  disabled?: boolean;
  onChange: (rows: Array<{ id: string; item: string; description: string }>) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[560px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-[35%] border border-zinc-300 px-2 py-1.5">Item</th>
              <th className="border border-zinc-300 px-2 py-1.5">Description</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.item} disabled={disabled}
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, item: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.description} disabled={disabled}
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `dr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, item: "", description: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Row
          </Button>
        </div>
      )}
    </div>
  );
}

/** Hardness readings (3.6.2). */
function HardnessReadingsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaHardnessReading[];
  disabled?: boolean;
  onChange: (rows: RlaHardnessReading[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[680px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-10 border border-zinc-300 px-2 py-1.5">Sl.</th>
              <th className="border border-zinc-300 px-2 py-1.5">Location / Component</th>
              <th className="w-24 border border-zinc-300 px-2 py-1.5">Value 1</th>
              <th className="w-24 border border-zinc-300 px-2 py-1.5">Value 2</th>
              <th className="w-24 border border-zinc-300 px-2 py-1.5">Value 3</th>
              <th className="border border-zinc-300 px-2 py-1.5">Remarks</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                {(["location", "v1", "v2", "v3", "remarks"] as const).map((f) => (
                  <td key={f} className="border border-zinc-300 px-1 py-1">
                    <Input className="h-7 text-xs" value={r[f]} disabled={disabled}
                      onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, [f]: e.target.value } : x)))} />
                  </td>
                ))}
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `hr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, location: "", v1: "", v2: "", v3: "", remarks: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Reading
          </Button>
        </div>
      )}
    </div>
  );
}

/** Photographs of one subsection — the same upload / caption / reorder
    behaviour as the Inspection Photographs page, scoped to the group. */
function SubsectionPhotos({
  photos,
  disabled,
  busyId,
  srcPrefix,
  bust,
  onUpload,
  onRemove,
  onCaption,
  onMove,
}: {
  photos: RlaPhoto[];
  disabled?: boolean;
  busyId: string | null;
  /** e.g. `/api/rla/<id>/upload?kind=photo` — the parent owns the report id. */
  srcPrefix: string;
  bust: number;
  onUpload: (entry: RlaPhoto | null, file: File) => void;
  onRemove: (entry: RlaPhoto) => void;
  onCaption: (id: string, caption: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  return (
    <div className="space-y-3">
      {photos.length === 0 ? (
        <div className="rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-5 text-center">
          <ImagePlus className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">No photographs added yet — each photograph prints on its own page.</p>
        </div>
      ) : null}
      {photos.map((ph, idx) => (
        <div key={ph.id} className="space-y-2.5 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold">Photograph {idx + 1}</p>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" className="h-7 px-2" title="Move earlier"
                disabled={idx === 0 || disabled || busyId !== null}
                onClick={() => onMove(ph.id, -1)}>↑</Button>
              <Button size="sm" variant="outline" className="h-7 px-2" title="Move later"
                disabled={idx === photos.length - 1 || disabled || busyId !== null}
                onClick={() => onMove(ph.id, 1)}>↓</Button>
            </div>
          </div>
          <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-2" style={{ minHeight: 160 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${srcPrefix}&path=${encodeURIComponent(ph.path)}&v=${bust}`}
              alt={ph.caption || `Photograph ${idx + 1}`}
              className="max-h-[300px] max-w-full object-contain"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Caption (printed directly below the photograph)</Label>
            <Input value={ph.caption} disabled={disabled} className="h-8 text-xs"
              placeholder="e.g. General view of the external surface"
              onChange={(e) => onCaption(ph.id, e.target.value.slice(0, 1000))} />
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <label className="cursor-pointer">
              <input type="file" accept="image/*" className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUpload(ph, f);
                  e.target.value = "";
                }} />
              <Button size="sm" variant="outline" disabled={disabled || busyId !== null} asChild>
                <span><RefreshCcw className="mr-2 h-3.5 w-3.5" /> Replace</span>
              </Button>
            </label>
            <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
              disabled={disabled || busyId !== null}
              onClick={() => onRemove(ph)}>
              <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove
            </Button>
          </div>
        </div>
      ))}
      {!disabled && (
        <div className="flex justify-end">
          <label className="cursor-pointer">
            <input type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUpload(null, f);
                e.target.value = "";
              }} />
            <Button size="sm" variant="outline" disabled={busyId === "new"} asChild>
              <span>
                {busyId === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                Add Photograph
              </span>
            </Button>
          </label>
        </div>
      )}
    </div>
  );
}

// ─── Fixed RLA report logos (client request) ─── the SAME two predefined
// assets for EVERY RLA report, shown from the moment the form opens — on
// the blank step-1 create panel (before any report detail is entered) and
// on every wizard page while filling, in saved drafts and in reopened
// reports. LEFT → TQ Cert – A TATA Enterprise · RIGHT → TÜV INDIA.
// The <img> sources are the permanent dedicated asset endpoint
// (/api/rla/logos/...) backed by the storage/logos files — NOT the
// client-logo upload/mapping endpoints and NOT derived from the selected
// client or plant, so changing either can never alter these logos. The
// PDF and Word generators print the same two files from the same single
// source of truth (src/lib/rla-logos.ts).
function RlaFixedLogosHeader() {
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border bg-white p-3">
      <img
        src="/api/rla/logos/rla-company-tq-cert.png"
        alt="TQ Cert – A TATA Enterprise"
        className="h-14 w-auto max-w-[220px] object-contain"
      />
      <img
        src="/api/rla/logos/rla-client-tuv-india.png"
        alt="TÜV INDIA"
        className="h-14 w-auto max-w-[220px] object-contain"
      />
    </div>
  );
}

export function RlaReportFormView() {
  const { selectedRlaReportId, openRlaReport, setView, goToMyDashboard, refresh, user } = useAppStore();
  // The report number is typed manually (automatic numbering removed 2026-12-16).
  const isAdminUser = user?.dashboardRole === "ADMIN";
  const [report, setReport] = useState<RlaReportRecord | null>(null);
  const [state, setState] = useState<RlaFormState>(defaultRlaFormState());
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [imgBust, setImgBust] = useState(0);
  // ── Wizard navigation — page-by-page editing, the same workflow as the
  // Piping / Vessel / Tank forms: one page visible at a time, circular
  // progress indicator on top, Previous / Save & Next at the bottom. Pages
  // 1-4 are fixed; page 5 onwards is one page per drawing.
  const [step, setStep] = useState(1);
  const [drawingBusy, setDrawingBusy] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);

  // Step-1 (new report) fields
  const [newClientId, setNewClientId] = useState("");
  const [newReportNumber, setNewReportNumber] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [newInspectorName, setNewInspectorName] = useState("");
  const [creating, setCreating] = useState(false);

  const mainFileRef = useRef<HTMLInputElement | null>(null);
  const sigFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadReport = useCallback(async (id: string) => {
    setLoading(true);
    setError("");
    try {
      const rec = await apiFetch<RlaReportRecord>(`/api/rla/${id}`);
      setReport(rec);
      const loadedState = parseFormState(rec.formState);
      setState(loadedState);
      // Autosave baseline: the just-loaded state counts as already saved —
      // opening the report never triggers a write, and the empty initial
      // state can never overwrite the stored data.
      autoSavedJsonRef.current = JSON.stringify(loadedState);
      autoLoadedRef.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the RLA report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void apiFetch<{ items: ClientItem[] }>("/api/clients")
      .then((r) => setClients(r.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (selectedRlaReportId) void loadReport(selectedRlaReportId);
  }, [selectedRlaReportId, loadReport]);

  async function createReport() {
    setError("");
    if (!newReportNumber.trim()) {
      setError("Report number is required — please enter a report number.");
      return;
    }
    if (!newClientId || !newLocation.trim()) {
      setError("Client and location are required.");
      return;
    }
    setCreating(true);
    try {
      const created = await apiFetch<RlaReportRecord>("/api/rla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType: "RLA_FIRST_PAGE",
          clientId: newClientId,
          reportNumber: newReportNumber.trim(),
          location: newLocation.trim(),
          inspectorName: newInspectorName.trim(),
        }),
      });
      toast.success(`RLA report ${created.reportNumber} created`);
      setNewClientId(""); setNewReportNumber(""); setNewLocation("");
      refresh();
      await loadReport(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the RLA report.");
    } finally {
      setCreating(false);
    }
  }

  function patchSignatory(key: (typeof SIGNATORY_KEYS)[number], patch: Partial<RlaSignatory>) {
    setState((s) => ({ ...s, [key]: { ...s[key], ...patch } }));
  }

  async function uploadImage(kind: RlaUploadKind, file: File) {
    if (!report) return;
    setUploading(kind);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      const res = await apiFetch<{ ok: boolean; formState: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      setState(parseFormState(res.formState));
      setImgBust((b) => b + 1);
      toast.success(kind === "main" ? "Main image uploaded" : "Signature uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  }

  async function removeImage(kind: RlaUploadKind) {
    if (!report) return;
    setUploading(kind);
    setError("");
    try {
      const res = await apiFetch<{ ok: boolean; formState: string }>(
        `/api/rla/${report.id}/upload?kind=${kind}`,
        { method: "DELETE" },
      );
      setState(parseFormState(res.formState));
      setImgBust((b) => b + 1);
      toast.success("Image removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the image.");
    } finally {
      setUploading(null);
    }
  }

  async function saveAll(thenPreview = false, override?: RlaFormState): Promise<boolean> {
    if (!report) return false;
    setSaving(true);
    setError("");
    try {
      const updated = await apiFetch<RlaReportRecord>(`/api/rla/${report.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inspectorName: report.inspectorName,
          location: report.location ?? "",
          // override lets same-tick state changes (e.g. addDrawing) persist
          // the NEW array instead of the render-time closure snapshot.
          formState: override ?? state,
        }),
      });
      // The PUT response does not include the client relation — keep the
      // loaded one so the header keeps showing the client name after a save.
      setReport({ ...updated, client: report.client ?? updated.client });
      setState(parseFormState(updated.formState));
      refresh();
      toast.success("RLA report saved");
      if (thenPreview) openRlaReport(report.id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the RLA report.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ── Wizard navigation — Save & Next persists the CURRENT page's data
  // before moving forward; Previous saves before going back. Nothing is
  // lost when navigating, refreshing or reopening the draft because every
  // move round-trips through the server.
  async function proceedToNext() {
    if (step >= lastStep) return;
    const ok = await saveAll();
    if (!ok) return; // stay on the page when the save failed
    setStep(step + 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goPrevious() {
    if (step <= 1) return;
    void saveAll(); // persist before navigating back
    setStep(step - 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ── Drawing pages (5 onwards) — handlers are keyed by the drawing's
  // stable id, so removing/renumbering never re-points an edit at the
  // wrong entry. ──
  function updateDrawing(id: string, patch: Partial<RlaDrawing>) {
    setState((s) => ({
      ...s,
      drawings: s.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    }));
  }

  async function addDrawing() {
    if (!report || !editable) return;
    const seq = state.drawings.length + 1;
    // (wizard page numbering: 2 fixed pages + one page per drawing)
    const entry: RlaDrawing = {
      id: `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
      heading: `Drawing ${seq}`,
      caption: "",
      imagePath: null,
      enabled: true,
    };
    const nextDrawings = [...state.drawings, entry];
    setState((s) => ({ ...s, drawings: nextDrawings }));
    setStep(drawingStart + seq - 1); // the new page becomes the wizard's last drawing page
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
    // Persist the NEW array explicitly — the plain saveAll would send the
    // render-time closure snapshot without the appended drawing.
    await saveAll(false, { ...state, drawings: nextDrawings });
    toast.success(`Drawing ${seq} page added`);
  }

  /** Excluding a drawing keeps its data and file; the drawing's wizard page
      disappears and auto-named headings that follow are renumbered (custom
      headings are never touched). */
  function removeDrawing(id: string) {
    setState((s) => ({
      ...s,
      drawings: renumberRlaDrawings(
        s.drawings.map((d) => (d.id === id ? { ...d, enabled: false } : d)),
      ),
    }));
  }

  function restoreDrawing(id: string) {
    setState((s) => ({
      ...s,
      drawings: renumberRlaDrawings(
        s.drawings.map((d) => (d.id === id ? { ...d, enabled: true } : d)),
      ),
    }));
  }

  async function uploadDrawingImage(id: string, file: File) {
    if (!report) return;
    const drawing = state.drawings.find((d) => d.id === id);
    if (!drawing) return;
    setDrawingBusy(id);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "drawing");
      // Replace semantics: the previous stored file is deleted server-side.
      if (drawing.imagePath) form.append("replacePath", drawing.imagePath);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      updateDrawing(id, { imagePath: res.path });
      setImgBust((b) => b + 1);
      toast.success("Drawing uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drawing upload failed.");
    } finally {
      setDrawingBusy(null);
    }
  }

  async function clearDrawingImage(id: string) {
    if (!report) return;
    const drawing = state.drawings.find((d) => d.id === id);
    if (!drawing) return;
    setDrawingBusy(id);
    try {
      if (drawing.imagePath) {
        await apiFetch(
          `/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}`,
          { method: "DELETE" },
        );
      }
      updateDrawing(id, { imagePath: null });
      toast.success("Drawing removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the drawing.");
    } finally {
      setDrawingBusy(null);
    }
  }

  // ── RLA calculation wiring ──
  // The engine is pure and runs live on every keystroke (client + PDF share
  // the exact same code path — the report can never disagree with the
  // editor). Incomplete inputs surface as validation messages, never as
  // assumed numbers.
  const calcResult = useMemo(
    () => computeRla(state.calc, report?.inspectionDate ?? ""),
    [state.calc, report?.inspectionDate],
  );

  // Rows shown by the nozzle sections (client request): the saved records,
  // or one default entry when the report has no nozzles yet — the section
  // is never empty. The default row is virtual: it only becomes a persisted
  // record when the engineer edits it, so refreshes never duplicate rows.
  const nozzleRows: RlaNozzleInput[] = state.calc.nozzles.length > 0
    ? state.calc.nozzles
    : [emptyNozzleRow(VIRTUAL_NOZZLE_ID, "N1")];

  // Next inspection due (Shell, client request): ½ remaining life capped at
  // 10 years from the inspection date, displayed as "November 2034". The
  // approved Month/Year override takes precedence in the UI.
  const shellNextDue = useMemo(() => {
    const half = calcResult.shell?.halfLife ?? null;
    if (half === null || half <= 0 || !report?.inspectionDate) return null;
    const base = new Date(report.inspectionDate);
    if (Number.isNaN(base.getTime())) return null;
    const due = new Date(base.getTime() + Math.min(half, 10) * 365.25 * 86_400_000);
    return {
      label: `${RLA_MONTHS[due.getUTCMonth()]} ${due.getUTCFullYear()}`,
      basis: "½ Remaining life (max 10 years) from the inspection date — API 510",
    };
  }, [calcResult.shell, report?.inspectionDate]);

  // ── Continuous automatic saving (client request) ── every change in the
  // calculation screen persists after a short debounce — Save is no longer
  // the only way to save. "Saved" shows only after the database confirmed
  // the PUT; a failure keeps every entry and offers an unobtrusive retry.
  // The dirty-check against the last-saved snapshot prevents extra writes.
  // NOTE: these hooks live ABOVE the `if (!report)` early return so the
  // hook order stays identical whether or not a report is open.
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const autoSavedJsonRef = useRef<string>("");
  const autoLoadedRef = useRef(false);
  const [autoRetryTick, setAutoRetryTick] = useState(0);
  useEffect(() => {
    if (!autoLoadedRef.current || !report) return;
    const editableNow = ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status);
    if (!editableNow) return;
    const json = JSON.stringify(state);
    if (json === autoSavedJsonRef.current) return;
    const timer = setTimeout(async () => {
      setAutoSaveStatus("saving");
      try {
        const res = await fetch(`/api/rla/${report.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ formState: state }),
        });
        if (!res.ok) throw new Error(`auto-save failed (${res.status})`);
        autoSavedJsonRef.current = json;
        setAutoSaveStatus("saved");
      } catch {
        // Entered data stays in state — retry or the Save button both work.
        setAutoSaveStatus("error");
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [state, autoRetryTick, report]);
  function retryAutoSave() { setAutoRetryTick((t) => t + 1); }

  function patchCalc(patch: Partial<RlaCalcInput>) {
    setState((s0) => {
      const calc: RlaCalcInput = { ...s0.calc, ...patch };
      // Automatic Initial Thickness (client request): the shell design
      // thickness populates the Long-Term "t initial" — never entered
      // twice, and it follows the design value whenever it changes.
      if (patch.shellDesignThicknessMm !== undefined) {
        calc.readingsShell = { ...s0.calc.readingsShell, tInitial: patch.shellDesignThicknessMm };
      }
      return { ...s0, calc };
    });
  }

  function patchCalcReadings(key: "readingsShell" | "readingsDish", patch: Partial<RlaCalcInput["readingsShell"]>) {
    setState((s0) => ({ ...s0, calc: { ...s0.calc, [key]: { ...s0.calc[key], ...patch } } }));
  }

  async function patchNozzle(id: string, patch: Partial<RlaNozzleInput>) {
    // The default (virtual) row becomes a real, persisted record on the
    // first edit — opening/refreshing the section alone never writes one.
    if (id === VIRTUAL_NOZZLE_ID && state.calc.nozzles.length === 0) {
      const entry: RlaNozzleInput = {
        ...emptyNozzleRow(`n${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, "N1"),
        ...patch,
      };
      const next = [entry];
      setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
      await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
      return;
    }
    setState((s0) => ({
      ...s0,
      calc: { ...s0.calc, nozzles: s0.calc.nozzles.map((n) => (n.id === id ? { ...n, ...patch } : n)) },
    }));
  }

  async function patchNozzleReadings(id: string, patch: Partial<RlaNozzleInput["readings"]>) {
    // Same default-row materialization as patchNozzle above.
    if (id === VIRTUAL_NOZZLE_ID && state.calc.nozzles.length === 0) {
      const entry = emptyNozzleRow(`n${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, "N1");
      entry.readings = { ...entry.readings, ...patch };
      const next = [entry];
      setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
      await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
      return;
    }
    setState((s0) => ({
      ...s0,
      calc: {
        ...s0.calc,
        nozzles: s0.calc.nozzles.map((n) =>
          n.id === id ? { ...n, readings: { ...n.readings, ...patch } } : n,
        ),
      },
    }));
  }

  async function removeNozzle(id: string) {
    const next = state.calc.nozzles.filter((n) => n.id !== id);
    setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
    await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
  }

  // ── Inspection photographs (page 5) — add / replace / remove / caption /
  // reorder. Files upload through the photo kind (pass-through store); the
  // entry metadata persists with formState like the drawings. ──
  async function uploadPhoto(photo: RlaPhoto | null, file: File) {
    if (!report) return;
    const busyKey = photo?.id ?? "new";
    setPhotoBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "photo");
      if (photo?.path) form.append("replacePath", photo.path);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      if (photo) {
        const next = state.photos.map((ph) => (ph.id === photo.id ? { ...ph, path: res.path } : ph));
        setState((s0) => ({ ...s0, photos: next }));
        await saveAll(false, { ...state, photos: next });
      } else {
        const entry: RlaPhoto = {
          id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
          path: res.path,
          caption: "",
          enabled: true,
        };
        const next = [...state.photos, entry];
        setState((s0) => ({ ...s0, photos: next }));
        await saveAll(false, { ...state, photos: next });
      }
      setImgBust((b) => b + 1);
      toast.success(photo ? "Photograph replaced" : "Photograph added");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photograph upload failed.");
    } finally {
      setPhotoBusy(null);
    }
  }

  async function removePhoto(photo: RlaPhoto) {
    if (!report) return;
    setPhotoBusy(photo.id);
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(photo.path)}`,
        { method: "DELETE" },
      );
      const next = state.photos.filter((ph) => ph.id !== photo.id);
      setState((s0) => ({ ...s0, photos: next }));
      await saveAll(false, { ...state, photos: next });
      toast.success("Photograph removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the photograph.");
    } finally {
      setPhotoBusy(null);
    }
  }

  function movePhoto(id: string, dir: -1 | 1) {
    const idx = state.photos.findIndex((ph) => ph.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= state.photos.length) return;
    const next = [...state.photos];
    [next[idx], next[target]] = [next[target], next[idx]];
    setState((s0) => ({ ...s0, photos: next }));
    void saveAll(false, { ...state, photos: next });
  }

  // ── Corrected body sections (2 Equipment Technical Data · 2.1 Reference
  //    Standard · 2.2 Scope of Inspection · 3 Site Observation) — every
  //    change persists through the same saveAll path as the older sections,
  //    and removing a section only clears its `enabled` flag (data kept). ──

  /** Pure state rewriter for a Site-Observation photo group — used by both
      setState and the saveAll override (same-tick persistence). */
  function withSitePhotos(
    s: RlaFormState,
    group: SitePhotoGroupKey,
    next: RlaPhoto[],
  ): RlaFormState {
    if (group === "av.externalPhotos") {
      return { ...s, siteObservation: { ...s.siteObservation, apiVisual: { ...s.siteObservation.apiVisual, externalPhotos: next } } };
    }
    if (group === "av.internalPhotos") {
      return { ...s, siteObservation: { ...s.siteObservation, apiVisual: { ...s.siteObservation.apiVisual, internalPhotos: next } } };
    }
    return {
      ...s,
      siteObservation: {
        ...s.siteObservation,
        [group]: { ...s.siteObservation[group], photos: next },
      },
    };
  }

  function sitePhotos(group: SitePhotoGroupKey): RlaPhoto[] {
    if (group === "av.externalPhotos") return state.siteObservation.apiVisual.externalPhotos;
    if (group === "av.internalPhotos") return state.siteObservation.apiVisual.internalPhotos;
    return state.siteObservation[group].photos;
  }

  function moveSitePhoto(group: SitePhotoGroupKey, id: string, dir: -1 | 1) {
    const list = sitePhotos(group);
    const idx = list.findIndex((ph) => ph.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const next = [...list];
    [next[idx], next[target]] = [next[target], next[idx]];
    setState((s) => withSitePhotos(s, group, next));
    void saveAll(false, withSitePhotos(state, group, next));
  }

  async function uploadSitePhoto(group: SitePhotoGroupKey, entry: RlaPhoto | null, file: File) {
    if (!report) return;
    const busyKey = entry?.id ?? "new";
    setPhotoBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "photo");
      if (entry?.path) form.append("replacePath", entry.path);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      const list = sitePhotos(group);
      let next: RlaPhoto[];
      if (entry) {
        next = list.map((ph) => (ph.id === entry.id ? { ...ph, path: res.path } : ph));
      } else {
        next = [
          ...list,
          { id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, path: res.path, caption: "", enabled: true },
        ];
      }
      setState((s) => withSitePhotos(s, group, next));
      await saveAll(false, withSitePhotos(state, group, next));
      setImgBust((b) => b + 1);
      toast.success(entry ? "Photograph replaced" : "Photograph added");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photograph upload failed.");
    } finally {
      setPhotoBusy(null);
    }
  }

  async function removeSitePhoto(group: SitePhotoGroupKey, entry: RlaPhoto) {
    if (!report) return;
    setPhotoBusy(entry.id);
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(entry.path)}`,
        { method: "DELETE" },
      );
      const next = sitePhotos(group).filter((ph) => ph.id !== entry.id);
      setState((s) => withSitePhotos(s, group, next));
      await saveAll(false, withSitePhotos(state, group, next));
      toast.success("Photograph removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the photograph.");
    } finally {
      setPhotoBusy(null);
    }
  }

  // Generic row patches for the new tables — each save round-trips so
  // nothing is lost on navigation or refresh.
  function patchTechRows(rows: RlaTechRow[]) {
    setState((s) => ({ ...s, equipmentTechData: { ...s.equipmentTechData, rows } }));
    void saveAll(false, { ...state, equipmentTechData: { ...state.equipmentTechData, rows } });
  }

  function patchRefStandards(next: { rows: RlaRefStdRow[]; removed: RlaRefStdRow[] }) {
    setState((s) => ({ ...s, referenceStandards: { ...s.referenceStandards, ...next } }));
    void saveAll(false, { ...state, referenceStandards: { ...state.referenceStandards, ...next } });
  }

  function patchScopeRows(rows: RlaScopeRow[]) {
    setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, rows } }));
    void saveAll(false, { ...state, scopeOfInspection: { ...state.scopeOfInspection, rows } });
  }

  function patchScopeText(value: string) {
    setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, text: { ...s.scopeOfInspection.text, value } } }));
  }

  type MethodGroupKey = "utThickness" | "weldScan" | "mpt" | "dpt" | "hardness";

  function patchMethod(
    key: MethodGroupKey,
    patch: Partial<RlaFormState["siteObservation"]["utThickness"]>,
  ) {
    setState((s) => ({
      ...s,
      siteObservation: {
        ...s.siteObservation,
        [key]: { ...s.siteObservation[key], ...patch },
      },
    }));
  }

  function patchApiVisual(patch: Partial<RlaFormState["siteObservation"]["apiVisual"]>) {
    setState((s) => ({
      ...s,
      siteObservation: { ...s.siteObservation, apiVisual: { ...s.siteObservation.apiVisual, ...patch } },
    }));
  }

  // Photo-group keys used by the Site Observation subsections.
  type SitePhotoGroupKey =
    | "av.externalPhotos"
    | "av.internalPhotos"
    | "utThickness"
    | "weldScan"
    | "mpt"
    | "dpt"
    | "hardness";

  // ── Table of Contents estimate (editor preview of PDF page 2+) ──
  // Numbers and titles come from the SAME section plan the exported PDF
  // prints (buildRlaSectionPlan) — the index can never disagree with the
  // report body. Page numbers here are a realistic ESTIMATE (multi-page
  // index included); the exported PDF computes them EXACTLY with its
  // multi-pass layout. Sections without content stay hidden, exactly like
  // the PDF.
  function estimateToc(): Array<{ num: string; title: string; page: number }> {
    const LINES_PER_PAGE = 44; // ≈ printable height / (12pt × 1.28)
    const charsPerLine = 90;
    const estLines = (value: string): number => {
      const segs = parseRich(value);
      const text = segs ? segs.map((s) => s.t).join("") : value;
      if (!text.trim()) return 0;
      return text.split("\n").reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
    };
    const groupCount = (list: Array<{ enabled: boolean; path: string }>): number =>
      list.filter((p) => p.enabled && p.path).length;
    const drawingCount = state.drawings.filter((d) => d.enabled && d.imagePath).length;
    const so = state.siteObservation;
    const av = so.apiVisual;
    const plan = buildRlaSectionPlan(state);
    // Reserve the index pages first (fixed row heights, ~21 entries per
    // page) — the PDF does the same reservation, so the estimates line up.
    const tocPages = Math.max(1, Math.ceil(plan.length / 21));
    let pageNo = 1 + tocPages; // cover + reserved index pages
    let used = Number.POSITIVE_INFINITY; // forces the first section onto a fresh page
    const place = (lines: number): number => {
      if (used + lines > LINES_PER_PAGE) {
        pageNo += 1;
        used = 0;
      }
      used += lines;
      return pageNo;
    };
    const out: Array<{ num: string; title: string; page: number }> = [];
    for (const e of plan) {
      let lines = 2;
      switch (e.key) {
        case "drawing":
          // One page per drawing; the entry points at the first one.
          lines = Math.max(1, drawingCount) * 38;
          break;
        case "techData": lines = 26; break;
        case "refStandard": lines = state.referenceStandards.rows.length + 3; break;
        case "scope": lines = estLines(state.scopeOfInspection.text.value) + state.scopeOfInspection.rows.length + 3; break;
        case "siteObservation": lines = 3; break;
        case "apiVisual": lines = 2; break;
        case "av.external": lines = estLines(av.external.value) + 2; break;
        case "av.externalPhotos": lines = Math.max(1, groupCount(av.externalPhotos)) * 38; break;
        case "av.internal": lines = estLines(av.internal.value) + 2; break;
        case "av.internalPhotos": lines = Math.max(1, groupCount(av.internalPhotos)) * 38; break;
        case "ut.readings": lines = so.utThickness.readings.length + estLines(so.utThickness.narrative.value) + 3; break;
        case "ut.photos": lines = Math.max(1, groupCount(so.utThickness.photos)) * 38; break;
        case "weld.params": lines = so.weldScan.parameters.length + 3; break;
        case "weld.details": lines = so.weldScan.details.length + estLines(so.weldScan.narrative.value) + 3; break;
        case "weld.photos": lines = Math.max(1, groupCount(so.weldScan.photos)) * 38; break;
        case "mpt.params": lines = so.mpt.parameters.length + 3; break;
        case "mpt.details": lines = estLines(so.mpt.narrative.value) + estLines(so.mpt.results.value) + 3; break;
        case "mpt.photos": lines = Math.max(1, groupCount(so.mpt.photos)) * 38; break;
        case "dpt.params": lines = so.dpt.parameters.length + 3; break;
        case "dpt.details": lines = estLines(so.dpt.narrative.value) + estLines(so.dpt.results.value) + 3; break;
        case "dpt.photos": lines = Math.max(1, groupCount(so.dpt.photos)) * 38; break;
        case "hardness.params": lines = so.hardness.parameters.length + 3; break;
        case "hardness.details": lines = so.hardness.hardnessReadings.length + estLines(so.hardness.acceptance.value) + 3; break;
        case "hardness.photos": lines = Math.max(1, groupCount(so.hardness.photos)) * 38; break;
        case "result": lines = estLines(state.result.value) + 2; break;
        case "observationSummary": lines = estLines(state.observationSummary.value) + 2; break;
        case "rlSummary": lines = 3; break;
        case "remanentLifeCalculation": lines = 34; break; // own fresh page + tables
        case "photos": lines = Math.max(1, groupCount(state.photos)) * 38; break;
        default: lines = 6; break; // calc sub-tables
      }
      out.push({ num: e.num, title: e.title, page: place(lines) });
    }
    return out;
  }

  async function exportPdf() {
    if (!report) return;
    try {
      const res = await apiFetch<Blob>(`/api/rla/${report.id}/pdf`);
      const url = URL.createObjectURL(res);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "PDF export failed.");
    }
  }

  // ── STEP 1: create ──
  if (!report) {
    return (
      <div className="space-y-6">
        {/* Fixed logos are visible immediately — before any report detail
            is entered (client request / acceptance test). */}
        <RlaFixedLogosHeader />
        <div>
          <Button variant="ghost" size="sm" onClick={() => { setView(selectedRlaReportId ? "rla-report-detail" : "pipeline-reports"); }}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back
          </Button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">New RLA Report — First Page</h1>
          <p className="text-sm text-muted-foreground">
            Remaining Life Assessment (fifth module). The report number cannot be changed later
            without editing the report.
          </p>
        </div>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        <Card>
          <CardHeader><CardTitle>Report identification</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Client *</Label>
              <Select value={newClientId} onValueChange={setNewClientId}>
                <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Report Number *</Label>
              <Input value={newReportNumber} onChange={(e) => setNewReportNumber(e.target.value)}
                placeholder="e.g. RLA/001 — type your own report number" />
            </div>
            <div className="space-y-1.5">
              <Label>Location / Plant / Unit *</Label>
              <SuggestInput field="location" value={newLocation} onChange={(v) => setNewLocation(v)}
                placeholder="e.g. Chennai Plant — Unit 2" />
            </div>
            <div className="space-y-1.5">
              <Label>Inspector Name</Label>
              <SuggestInput field="inspectorName" value={newInspectorName} onChange={(v) => setNewInspectorName(v)}
                placeholder="Defaults to your account name" />
            </div>
            <div className="md:col-span-2 flex justify-end">
              <Button onClick={createReport} disabled={creating}>
                {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Create &amp; Open Editor
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const editable = ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status) || false;

  // ── Wizard pages — the PDF follows this exact structure ──
  // 1 Cover · 2 Table of Contents · 3+ one page per Equipment Drawing
  // (report section 1, one drawing per PDF page) · Equipment Technical
  // Data (2) · Site Observation (3) · Result & Summary (4–5) · Remanent
  // Life Calculation (6) · Inspection Photographs (7). Excluded drawings
  // do not occupy a wizard page (their data stays restorable) — the same
  // way they never reach the PDF or the TOC.
  const enabledDrawings = state.drawings.filter((d) => d.enabled);
  const wizardPages = rlaWizardPages(enabledDrawings.length);
  const drawingStart = 3;
  const techDataStep = drawingStart + enabledDrawings.length;
  const siteObsStep = techDataStep + 1;
  const resultStep = siteObsStep + 1;
  const calcStep = resultStep + 1;
  const photosStep = calcStep + 1;
  // The numbered section plan — the SAME builder the PDF and the Word
  // export use, so the editor headings, the index and the printed report
  // always carry the same numbers. Plain computation (NOT useMemo) — these
  // run below the `!report` early return, so hooks must not appear here.
  const plan = buildRlaSectionPlan(state);
  const planByKey = new Map(plan.map((e) => [e.key, e]));
  const numbered = (key: string, fallback: string): string => {
    const e = planByKey.get(key);
    return e ? `${e.num}. ${e.title}` : fallback;
  };
  // Component rows for the Remanent Life Summary (page 3 + PDF): only
  // components whose required thickness actually computed are listed.
  const summaryRows: Array<{ name: string; nominal: string; actual: string; required: string; rate: string; life: string; half: string }> = [];
  for (const c of [calcResult.shell, calcResult.dish, ...calcResult.nozzles]) {
    if (!c || c.tRequired === null) continue;
    summaryRows.push({
      name: c.name,
      nominal: c.tInitial !== null ? fmt(c.tInitial) : "—",
      actual: fmt(c.tActual),
      required: fmt(c.tRequired),
      rate: fmt(c.rate, 4),
      life: c.remainingLife !== null ? fmt(c.remainingLife, 1) : "—",
      half: c.halfLife !== null ? fmt(c.halfLife, 1) : "—",
    });
  }
  const lastStep = wizardPages.length;
  // A removed drawing shrinks the page list — clamp the visible step so the
  // wizard never shows an empty page (step state itself is kept, so
  // restoring the drawing brings the user right back to it).
  const currentStep = Math.min(step, lastStep);

  // Sections currently excluded (enabled=false) — shown in the restore
  // panel. Removing a section never touches its saved data, so restoring
  // brings back exactly what was typed.
  const removedSections: Array<{ key: string; label: string; restore: () => void }> = [];
  if (!state.result.enabled) {
    removedSections.push({
      key: "result",
      label: RLA_SECTION_TITLES.result,
      restore: () => setState((s) => ({ ...s, result: { ...s.result, enabled: true } })),
    });
  }
  if (!state.observationSummary.enabled) {
    removedSections.push({
      key: "observationSummary",
      label: RLA_SECTION_TITLES.observationSummary,
      restore: () => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, enabled: true } })),
    });
  }
  if (!state.remanentLifeCalculation.enabled) {
    removedSections.push({
      key: "remanentLifeCalculation",
      label: RLA_SECTION_TITLES.remanentLifeCalculation,
      restore: () => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, enabled: true } })),
    });
  }
  for (const key of RLA_CALC_KEYS) {
    if (!state.remanentLifeCalculation.subs[key].enabled) {
      removedSections.push({
        key,
        label: RLA_CALC_LABELS[key],
        restore: () =>
          setState((s) => ({
            ...s,
            remanentLifeCalculation: {
              ...s.remanentLifeCalculation,
              subs: { ...s.remanentLifeCalculation.subs, [key]: { enabled: true } },
            },
          })),
      });
    }
  }
  for (const d of state.drawings) {
    if (!d.enabled) {
      removedSections.push({
        key: d.id,
        label: d.heading.trim() || "Drawing",
        restore: () => restoreDrawing(d.id),
      });
    }
  }
  if (!state.equipmentTechData.enabled) {
    removedSections.push({
      key: "equipmentTechData",
      label: RLA_BODY_TITLES.techData,
      restore: () => setState((s) => ({ ...s, equipmentTechData: { ...s.equipmentTechData, enabled: true } })),
    });
  }
  if (!state.referenceStandards.enabled) {
    removedSections.push({
      key: "referenceStandards",
      label: RLA_BODY_TITLES.refStandard,
      restore: () => setState((s) => ({ ...s, referenceStandards: { ...s.referenceStandards, enabled: true } })),
    });
  }
  if (!state.scopeOfInspection.enabled) {
    removedSections.push({
      key: "scopeOfInspection",
      label: RLA_BODY_TITLES.scope,
      restore: () => setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, enabled: true } })),
    });
  }
  if (!state.siteObservation.enabled) {
    removedSections.push({
      key: "siteObservation",
      label: RLA_BODY_TITLES.siteObservation,
      restore: () => setState((s) => ({ ...s, siteObservation: { ...s.siteObservation, enabled: true } })),
    });
  }
  if (!state.siteObservation.apiVisual.enabled) {
    removedSections.push({
      key: "apiVisual",
      label: RLA_BODY_TITLES.apiVisual,
      restore: () => patchApiVisual({ enabled: true }),
    });
  }
  for (const [gKey, label] of [
    ["utThickness", RLA_BODY_TITLES.utThickness],
    ["weldScan", RLA_BODY_TITLES.weldScan],
    ["mpt", RLA_BODY_TITLES.mpt],
    ["dpt", RLA_BODY_TITLES.dpt],
    ["hardness", RLA_BODY_TITLES.hardness],
  ] as Array<[MethodGroupKey, string]>) {
    if (!state.siteObservation[gKey].enabled) {
      removedSections.push({
        key: gKey,
        label,
        restore: () => patchMethod(gKey, { enabled: true }),
      });
    }
  }

  // ── EDITOR ──
  return (
    <div className="space-y-6">
      {/* Fixed logos stay visible on every wizard page while filling (see
          RlaFixedLogosHeader above for the client-request rationale). */}
      <RlaFixedLogosHeader />
      <div>
        <Button variant="ghost" size="sm" onClick={() => openRlaReport(report.id)}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to preview
        </Button>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">RLA First Page — {report.reportNumber}</h1>
          <Badge variant="outline" className="border-rose-400 text-rose-700 text-[10px]">RLA</Badge>
          <Badge variant="outline" className="text-[10px]">{report.status}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Client: <span className="font-medium text-foreground">{report.client?.name ?? "—"}</span>
          {" · "}Location: <span className="font-medium text-foreground">{report.location || "—"}</span>
        </p>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {/* ─── Page indicator — circular numbered steps, same visual style and
          interaction as the Piping / Vessel / Tank report workflows:
          amber = current page, emerald ✓ = completed, grey = upcoming. ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {/* Clickable page indicator (client request): jump directly to any
            page — the CURRENT page is saved first (the same save-before-move
            contract as Next/Previous), so nothing is ever lost. */}
        <ClickableSteps
          steps={wizardPages}
          step={currentStep}
          onSelect={(n) => {
            if (n === currentStep) return;
            void saveAll().then((ok) => {
              if (!ok) return; // stay when the save failed — data preserved
              setStep(n);
              if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
            });
          }}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Page {currentStep} of {lastStep} — {wizardPages[currentStep - 1]?.label ?? ""}
        </span>
      </div>

      {/* ═══ PAGE 1 — COVER ═══ */}
      {currentStep === 1 && (
      <>
      {/* ── First-page caption lines — printed ABOVE the equipment image ── */}
      <Card>
        <CardHeader>
          <CardTitle>First-Page Captions (printed above the equipment image)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Caption line 1 — Equipment Name</Label>
            {editable ? (
              <RichTextArea value={state.frontCaption1.value} rows={2}
                placeholder="Equipment Name — bold, italic, colour, gold highlighting and alignment all supported"
                onChange={(v) => setState((st) => ({ ...st, frontCaption1: { ...st.frontCaption1, value: v } }))} />
            ) : (
              <div className="min-h-[44px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.frontCaption1.value} />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Caption line 2 — equipment description / title</Label>
            {editable ? (
              <RichTextArea value={state.frontCaption2.value} rows={2}
                placeholder="Additional equipment description / title — formatted independently of line 1"
                onChange={(v) => setState((st) => ({ ...st, frontCaption2: { ...st.frontCaption2, value: v } }))} />
            ) : (
              <div className="min-h-[44px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.frontCaption2.value} />
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            The first page prints ONLY the header, these two caption lines, the equipment image
            and the footer — no client/report details table and no sign-off boxes.
          </p>
        </CardContent>
      </Card>

      {/* ── Main image ── */}
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>Main Image (first page)</CardTitle>
          <div className="flex items-center gap-2">
            <input ref={mainFileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadImage("main", f);
                e.target.value = "";
              }} />
            <Button size="sm" variant="outline" disabled={!editable || uploading === "main"}
              onClick={() => mainFileRef.current?.click()}>
              {uploading === "main" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                : state.mainImagePath ? <RefreshCcw className="mr-2 h-4 w-4" /> : <ImagePlus className="mr-2 h-4 w-4" />}
              {state.mainImagePath ? "Replace Image" : "Upload Image"}
            </Button>
            {state.mainImagePath && (
              <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                disabled={!editable || uploading === "main"} onClick={() => void removeImage("main")}>
                <Trash2 className="mr-2 h-4 w-4" /> Remove
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3"
            style={{ minHeight: 300 }}>
            {state.mainImagePath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/rla/${report.id}/upload?kind=main&v=${imgBust}`}
                alt="RLA main image preview"
                className="max-h-[520px] max-w-full object-contain"
              />
            ) : (
              <div className="py-16 text-center text-sm text-muted-foreground">
                No image uploaded yet. Click <strong>Upload Image</strong> to choose one from your
                desktop — it is shown here immediately and placed on the first page of the PDF.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── First-page Sign-Off — Reviewed By name and designation are
          TYPEABLE free text (per the client's correction: never fixed,
          never a dropdown). The same values print in the report's
          first-page sign-off block; empty fields keep the company default
          from rla-form.ts. ── */}
      <Card>
        <CardHeader>
          <CardTitle>Sign-Off (printed on the first page)</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          {SIGNATORY_KEYS.map((sk) => (
            <div key={sk} className="space-y-2 rounded-md border p-3">
              <Label className="text-xs font-semibold">{SIGNATORY_LABELS[sk]}</Label>
              <div className="space-y-1">
                <Label className="text-xs">Name</Label>
                <Input
                  value={state[sk].name}
                  onChange={(e) => patchSignatory(sk, { name: e.target.value })}
                  placeholder={sk === "reviewedBy" ? "e.g. Rahul Sharma" : "Name"}
                  className="text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Designation</Label>
                <Input
                  value={state[sk].designation}
                  onChange={(e) => patchSignatory(sk, { designation: e.target.value })}
                  placeholder="e.g. Senior Inspector"
                  className="text-sm"
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      </>
      )}

      {/* ═══ PAGE 2 — TABLE OF CONTENTS (generated automatically) ═══ */}
      {currentStep === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Table of Contents</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border bg-white px-6 py-5">
              <p className="text-center text-base font-bold tracking-wide">TABLE OF CONTENTS</p>
              <div className="mb-3 mt-2 border-t border-zinc-400" />
              {estimateToc().length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  No sections are included in the report yet — the list builds automatically from
                  the pages you fill in.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {estimateToc().map((e, i) => {
                    const level = e.num.split(".").length - 1;
                    return (
                      <div key={`${e.num}-${i}`} className={`flex items-baseline gap-2 text-sm ${level === 0 ? "font-semibold" : "text-zinc-700"}`} style={level > 0 ? { paddingLeft: level * 18 } : undefined}>
                        <span className={level === 0 ? "font-semibold" : ""}>{e.num}. {e.title}</span>
                        <span className="flex-1 border-b border-dotted border-zinc-300" aria-hidden />
                        <span className="tabular-nums text-zinc-700">{e.page}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Generated automatically from the sections currently included in the report — removed
              sections disappear from this list and the hierarchical numbering updates instantly.
              When the entries exceed one page the index continues onto the next page (fonts and
              spacing are never reduced). Page numbers are finalized exactly in the exported PDF
              and always match the printed pages.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ═══ EQUIPMENT TECHNICAL DATA PAGE (2 · 2.1 Reference Standard · 2.2 Scope) ═══ */}
      {currentStep === techDataStep && (
      <>
      {state.equipmentTechData.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("techData", RLA_BODY_TITLES.techData)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.techData}
              onClick={() => setState((s) => ({ ...s, equipmentTechData: { ...s.equipmentTechData, enabled: false } }))}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Structured technical data printed directly after the Equipment Drawing. Units shown
              beside a field are FIXED (part of the field format — kg/cm², °C, mm, m, m³); date
              fields use date pickers. Values are editable.
            </p>
            <TechDataEditor rows={state.equipmentTechData.rows} disabled={!editable} onChange={patchTechRows} />
          </CardContent>
        </Card>
      ) : null}

      {state.referenceStandards.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("refStandard", RLA_BODY_TITLES.refStandard)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.refStandard}
              onClick={() => setState((s) => ({ ...s, referenceStandards: { ...s.referenceStandards, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            <RefStandardsEditor
              rows={state.referenceStandards.rows}
              removed={state.referenceStandards.removed}
              disabled={!editable}
              onChange={patchRefStandards}
            />
          </CardContent>
        </Card>
      ) : null}

      {state.scopeOfInspection.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("scope", RLA_BODY_TITLES.scope)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.scope}
              onClick={() => setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            <ScopeEditor
              text={state.scopeOfInspection.text.value}
              rows={state.scopeOfInspection.rows}
              disabled={!editable}
              onText={patchScopeText}
              onRows={patchScopeRows}
            />
          </CardContent>
        </Card>
      ) : null}
      </>
      )}

      {/* ═══ SITE OBSERVATION PAGE (3 · 3.1 API Visual · 3.2–3.6 test methods) ═══ */}
      {currentStep === siteObsStep && state.siteObservation.enabled && (
      <>
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>{numbered("siteObservation", RLA_BODY_TITLES.siteObservation)}</CardTitle>
          <RemoveSectionButton
            label={RLA_BODY_TITLES.siteObservation}
            onClick={() => setState((s) => ({ ...s, siteObservation: { ...s.siteObservation, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            The Site Observation chapter: 3.1 API Visual Inspection (External / Internal and their
            photographs), 3.2 UT Thickness Measurement, 3.3 Weld Scan, 3.4 MPT, 3.5 DPT and
            3.6 Hardness Testing — each with Parameters, Details and Photographs subsections.
          </p>

          {/* ── 3.1 API Visual Inspection ── */}
          {state.siteObservation.apiVisual.enabled ? (
          <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">{numbered("apiVisual", RLA_BODY_TITLES.apiVisual)}</p>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                title={`Remove "${RLA_BODY_TITLES.apiVisual}" from the report — its content is kept and can be restored`}
                onClick={() => patchApiVisual({ enabled: false })}>
                <Minus className="h-4 w-4" />
              </Button>
            </div>
            {(() => {
              const av = state.siteObservation.apiVisual;
              const photoBlock = (group: SitePhotoGroupKey, entryKey: string, title: string) => (
                <div className="rounded-md border bg-zinc-50/50 p-2.5">
                  <p className="mb-2 text-xs font-semibold">{numbered(entryKey, title)}</p>
                  <SubsectionPhotos
                    photos={sitePhotos(group)}
                    disabled={!editable}
                    busyId={photoBusy}
                    srcPrefix={`/api/rla/${report.id}/upload?kind=photo`}
                    bust={imgBust}
                    onUpload={(entry, file) => void uploadSitePhoto(group, entry, file)}
                    onRemove={(entry) => void removeSitePhoto(group, entry)}
                    onCaption={(id, caption) => {
                      const next = sitePhotos(group).map((ph) => (ph.id === id ? { ...ph, caption } : ph));
                      setState((s) => withSitePhotos(s, group, next));
                    }}
                    onMove={(id, dir) => moveSitePhoto(group, id, dir)}
                  />
                </div>
              );
              return (
                <>
                  <div className="rounded-md border bg-zinc-50/50 p-2.5">
                    <p className="mb-2 text-xs font-semibold">{numbered("av.external", RLA_BODY_TITLES.externalInspection)}</p>
                    {editable ? (
                      <RichTextArea value={av.external.value} rows={5} defaultJustify
                        placeholder="Record the external visual inspection findings here"
                        onChange={(v) => patchApiVisual({ external: { ...av.external, value: v } })} />
                    ) : (
                      <div className="min-h-[60px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                        <RichTextDisplay value={av.external.value} defaultJustify />
                      </div>
                    )}
                  </div>
                  {photoBlock("av.externalPhotos", "av.externalPhotos", RLA_BODY_TITLES.externalPhotos)}
                  <div className="rounded-md border bg-zinc-50/50 p-2.5">
                    <p className="mb-2 text-xs font-semibold">{numbered("av.internal", RLA_BODY_TITLES.internalInspection)}</p>
                    {editable ? (
                      <RichTextArea value={av.internal.value} rows={5} defaultJustify
                        placeholder="Record the internal visual inspection findings here"
                        onChange={(v) => patchApiVisual({ internal: { ...av.internal, value: v } })} />
                    ) : (
                      <div className="min-h-[60px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                        <RichTextDisplay value={av.internal.value} defaultJustify />
                      </div>
                    )}
                  </div>
                  {photoBlock("av.internalPhotos", "av.internalPhotos", RLA_BODY_TITLES.internalPhotos)}
                </>
              );
            })()}
          </div>
          ) : (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              3.1 API Visual Inspection is excluded — restore it from the Removed sections panel below.
            </p>
          )}

          {/* ── 3.2–3.6 test-method groups ── */}
          {([
            ["utThickness", "ut", "ut.params", "ut.readings", "ut.photos", RLA_BODY_TITLES.utThickness, RLA_BODY_TITLES.utParameters, RLA_BODY_TITLES.utReadings],
            ["weldScan", "weld", "weld.params", "weld.details", "weld.photos", RLA_BODY_TITLES.weldScan, RLA_BODY_TITLES.weldParameters, RLA_BODY_TITLES.weldDetails],
            ["mpt", "mpt", "mpt.params", "mpt.details", "mpt.photos", RLA_BODY_TITLES.mpt, RLA_BODY_TITLES.mptParameters, RLA_BODY_TITLES.mptDetails],
            ["dpt", "dpt", "dpt.params", "dpt.details", "dpt.photos", RLA_BODY_TITLES.dpt, RLA_BODY_TITLES.dptParameters, RLA_BODY_TITLES.dptDetails],
            ["hardness", "hardness", "hardness.params", "hardness.details", "hardness.photos", RLA_BODY_TITLES.hardness, RLA_BODY_TITLES.hardnessParameters, RLA_BODY_TITLES.hardnessDetails],
          ] as Array<[MethodGroupKey, string, string, string, string, string, string, string]>).map(([gKey, pfx, pKey, dKey, phKey, gTitle, pTitle, dTitle]) => {
            const g = state.siteObservation[gKey];
            return (
              <div key={gKey} className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold">{numbered(pfx, gTitle)}</p>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    title={`Remove "${gTitle}" from the report — its content is kept and can be restored`}
                    onClick={() => patchMethod(gKey, { enabled: false })}>
                    <Minus className="h-4 w-4" />
                  </Button>
                </div>
                {/* UT: the Probe Details (parameters) table is REMOVED —
                    readings and photographs only. Other methods keep their
                    parameter tables. */}
                {gKey !== "utThickness" ? (
                  <div className="rounded-md border bg-zinc-50/50 p-2.5">
                    <p className="mb-2 text-xs font-semibold">{numbered(pKey, pTitle)}</p>
                    <ParamsEditor rows={g.parameters} disabled={!editable}
                      onChange={(rows) => patchMethod(gKey, { parameters: rows })} />
                  </div>
                ) : null}
                <div className="rounded-md border bg-zinc-50/50 p-2.5">
                  <p className="mb-2 text-xs font-semibold">{numbered(dKey, dTitle)}</p>
                  {gKey === "utThickness" ? (
                    <>
                      <UtReadingsEditor rows={g.readings} disabled={!editable}
                        onChange={(rows) => patchMethod(gKey, { readings: rows })} />
                      {editable ? (
                        <div className="mt-2">
                          <RichTextArea value={g.narrative.value} rows={4} defaultJustify
                            placeholder="Thickness measurement observations (optional)"
                            onChange={(v) => patchMethod(gKey, { narrative: { ...g.narrative, value: v } })} />
                        </div>
                      ) : (
                        <div className="mt-2 min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.narrative.value} defaultJustify />
                        </div>
                      )}
                    </>
                  ) : gKey === "weldScan" ? (
                    <>
                      <WeldDetailsEditor rows={g.details} disabled={!editable}
                        onChange={(rows) => patchMethod(gKey, { details: rows })} />
                      {editable ? (
                        <div className="mt-2">
                          <RichTextArea value={g.narrative.value} rows={4} defaultJustify
                            placeholder="Weld scan details narrative (optional)"
                            onChange={(v) => patchMethod(gKey, { narrative: { ...g.narrative, value: v } })} />
                        </div>
                      ) : (
                        <div className="mt-2 min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.narrative.value} defaultJustify />
                        </div>
                      )}
                    </>
                  ) : gKey === "hardness" ? (
                    <>
                      <HardnessReadingsEditor rows={g.hardnessReadings} disabled={!editable}
                        onChange={(rows) => patchMethod(gKey, { hardnessReadings: rows })} />
                      {editable ? (
                        <div className="mt-2">
                          <RichTextArea value={g.acceptance.value} rows={4} defaultJustify
                            placeholder="Acceptance criteria"
                            onChange={(v) => patchMethod(gKey, { acceptance: { ...g.acceptance, value: v } })} />
                        </div>
                      ) : (
                        <div className="mt-2 min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.acceptance.value} defaultJustify />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {editable ? (
                        <RichTextArea value={g.narrative.value} rows={4} defaultJustify
                          placeholder="Testing details"
                          onChange={(v) => patchMethod(gKey, { narrative: { ...g.narrative, value: v } })} />
                      ) : (
                        <div className="min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.narrative.value} defaultJustify />
                        </div>
                      )}
                      <p className="mt-3 mb-1.5 text-xs font-semibold">Observation and Results</p>
                      {editable ? (
                        <RichTextArea value={g.results.value} rows={4} defaultJustify
                          placeholder="e.g. Accept — no reportable indications"
                          onChange={(v) => patchMethod(gKey, { results: { ...g.results, value: v } })} />
                      ) : (
                        <div className="min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.results.value} defaultJustify />
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div className="rounded-md border bg-zinc-50/50 p-2.5">
                  <p className="mb-2 text-xs font-semibold">{numbered(phKey, "Photographs")}</p>
                  <SubsectionPhotos
                    photos={sitePhotos(gKey)}
                    disabled={!editable}
                    busyId={photoBusy}
                    srcPrefix={`/api/rla/${report.id}/upload?kind=photo`}
                    bust={imgBust}
                    onUpload={(entry, file) => void uploadSitePhoto(gKey, entry, file)}
                    onRemove={(entry) => void removeSitePhoto(gKey, entry)}
                    onCaption={(id, caption) => {
                      const next = sitePhotos(gKey).map((ph) => (ph.id === id ? { ...ph, caption } : ph));
                      setState((s) => withSitePhotos(s, gKey, next));
                    }}
                    onMove={(id, dir) => moveSitePhoto(gKey, id, dir)}
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      </>
      )}

      {/* ═══ RESULT & SUMMARY PAGE (4 Result · 5 Observation and Summary · 6 Remanent Life Summary) ═══ */}
      {currentStep === resultStep && (
      <>
      {/* Result — large rich-text area with the shared formatting toolbar */}
      {state.result.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("result", RLA_SECTION_TITLES.result)}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.result}
              onClick={() => setState((s) => ({ ...s, result: { ...s.result, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            {editable ? (
              <RichTextArea
                value={state.result.value}
                onChange={(v) => setState((s) => ({ ...s, result: { ...s.result, value: v } }))}
                rows={10}
                defaultJustify
                placeholder="Type the result here — select text to open the formatting toolbar (bold, italic, underline, text colour, highlight, justify, undo/redo)"
              />
            ) : (
              <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.result.value} defaultJustify />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Observation and Summary — same rich-text behaviour as Result */}
      {state.observationSummary.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("observationSummary", RLA_SECTION_TITLES.observationSummary)}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.observationSummary}
              onClick={() => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            {editable ? (
              <RichTextArea
                value={state.observationSummary.value}
                onChange={(v) => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, value: v } }))}
                rows={10}
                defaultJustify
                placeholder="Type the observations and summary here — same formatting toolbar as the other reports"
              />
            ) : (
              <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.observationSummary.value} defaultJustify />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* 2.3 Remnant Life Summary — the heading ALWAYS prints in the report
          (immediately after 2.2 Observation and Summary); the table content
          will be provided by the client in a later round, so the editor
          intentionally shows NO table, columns or sample values here. */}
      <Card>
        <CardHeader>
          <CardTitle>{numbered("rlSummary", RLA_BODY_TITLES.rlSummary)}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            This heading always prints in the report, immediately after 2.2 Observation and
            Summary. No table, columns, rows or sample values are created for now — the table
            content will be added when provided.
          </p>
        </CardContent>
      </Card>
      </>
      )}

      {/* ═══ REMANENT LIFE CALCULATION PAGE (section 7, subs 7.1–7.7) ═══ */}
      {currentStep === calcStep && (state.remanentLifeCalculation.enabled || RLA_CALC_KEYS.some((k) => state.remanentLifeCalculation.subs[k].enabled)) ? (
      <>
      {calcResult.errors.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p className="mb-1 font-semibold">The calculation is incomplete — enter the missing data (nothing is assumed):</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {calcResult.errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </div>
      )}
      {calcResult.warnings.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="mb-1 font-semibold">Code-limit warnings:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {calcResult.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}

      {/* ── Design Data — equipment, vessel orientation, head geometry ── */}
      {state.remanentLifeCalculation.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>Design Data</CardTitle>
          <RemoveSectionButton
            label={RLA_SECTION_TITLES.remanentLifeCalculation}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">Equipment name (cover page)</Label>
              <SuggestInput field="equipmentDescription" value={state.equipmentName} disabled={!editable}
                placeholder="e.g. CSA Horizontal Storage Tank"
                onChange={(v) => setState((s) => ({ ...s, equipmentName: v.slice(0, 200) }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Vessel orientation</Label>
              <Select value={state.calc.vesselOrientation} onValueChange={(v) => patchCalc({ vesselOrientation: v as RlaCalcInput["vesselOrientation"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="HORIZONTAL">Horizontal pressure vessel</SelectItem>
                  <SelectItem value="VERTICAL">Vertical pressure vessel</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Head type (dish end geometry)</Label>
              <Select value={state.calc.headType} onValueChange={(v) => patchCalc({ headType: v as RlaCalcInput["headType"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RLA_HEAD_TYPES.map((h) => (
                    <SelectItem key={h.value} value={h.value}>{h.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-zinc-500">Formulas per {calcResult.headClause} — never interchanged between geometries.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Design pressure P</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.designPressure} disabled={!editable}
                  placeholder="e.g. 2" onChange={(e) => patchCalc({ designPressure: e.target.value })} />
                <Select value={state.calc.pressureUnit} onValueChange={(v) => patchCalc({ pressureUnit: v as RlaCalcInput["pressureUnit"] })}>
                  <SelectTrigger className="w-[7.5rem] shrink-0 border-amber-300 bg-[#FCF7E3]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {/* Unit selectors (client request): the entered value is
                preserved; computeRla converts to canonical mm internally.
                Pale yellow = type here (editor only, never exported). */}
            <div className="space-y-1">
              <Label className="text-xs">Corrosion allowance CA</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.corrosionAllowance} disabled={!editable}
                  placeholder="e.g. 1.5" onChange={(e) => patchCalc({ corrosionAllowance: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.corrosionAllowanceUnit ?? "mm"}
                  onChange={(e) => patchCalc({ corrosionAllowanceUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_THICKNESS_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Shell inside diameter D</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.shellDiameterMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(e) => patchCalc({ shellDiameterMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.shellDiameterUnit ?? "mm"}
                  onChange={(e) => patchCalc({ shellDiameterUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_DIAMETER_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Shell design thickness</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.shellDesignThicknessMm} disabled={!editable}
                  placeholder="e.g. 6" onChange={(e) => patchCalc({ shellDesignThicknessMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.shellDesignThicknessUnit ?? "mm"}
                  onChange={(e) => patchCalc({ shellDesignThicknessUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_THICKNESS_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 1. Allowable Stress Values ── */}
      {state.remanentLifeCalculation.subs.allowableStress.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.allowableStress", RLA_CALC_LABELS.allowableStress)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.allowableStress}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, allowableStress: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Allowable stress S</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.allowableStress} disabled={!editable}
                  placeholder="e.g. 115" onChange={(e) => patchCalc({ allowableStress: e.target.value })} />
                <Select value={state.calc.stressUnit} onValueChange={(v) => patchCalc({ stressUnit: v as RlaCalcInput["stressUnit"] })}>
                  <SelectTrigger className="w-[7.5rem] shrink-0 border-amber-300 bg-[#FCF7E3]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <NumField label="Joint efficiency E (UW-12)" value={state.calc.jointEfficiency} disabled={!editable}
              placeholder="e.g. 1" onChange={(v) => patchCalc({ jointEfficiency: v })} />
            <NumField label="Shell MOC" value={state.calc.shellMoc} disabled={!editable}
              placeholder="e.g. SA 240, SS316L" onChange={(v) => patchCalc({ shellMoc: v })} />
            <NumField label="Head MOC" value={state.calc.headMoc} disabled={!editable}
              placeholder="e.g. SA 240, SS316L" onChange={(v) => patchCalc({ headMoc: v })} />
            <NumField label="Nozzle MOC" value={state.calc.nozzleMoc} disabled={!editable}
              placeholder="e.g. SA 312, TP316L" onChange={(v) => patchCalc({ nozzleMoc: v })} />
          </div>
          <p className="text-xs text-muted-foreground">
            Maximum allowable stress at design temperature per ASME Section II, Part D; joint efficiency per ASME VIII-1, UW-12.
          </p>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 2. Shell Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.shellMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.shellMinThickness", RLA_CALC_LABELS.shellMinThickness)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.shellMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, shellMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          {calcResult.shell ? <CalcStepsTable steps={calcResult.shell.steps} /> : (
            <p className="text-xs text-muted-foreground">Enter the design data above to compute the shell required thickness (t = P·R / (S·E − 0.6·P), ASME VIII-1 UG-27(c)(1)).</p>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 3. Dish End Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.dishEndMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.dishEndMinThickness", RLA_CALC_LABELS.dishEndMinThickness)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.dishEndMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, dishEndMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Dish end inside diameter D</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.dishDiameterMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(e) => patchCalc({ dishDiameterMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.dishDiameterUnit ?? "mm"}
                  onChange={(e) => patchCalc({ dishDiameterUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_DIAMETER_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Dish end design thickness</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.dishDesignThicknessMm} disabled={!editable}
                  placeholder="e.g. 6" onChange={(e) => patchCalc({ dishDesignThicknessMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.dishDesignThicknessUnit ?? "mm"}
                  onChange={(e) => patchCalc({ dishDesignThicknessUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_THICKNESS_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            {(state.calc.headType === "TORI_GENERAL") && (
              <>
                <NumField label="Inside crown radius L (mm)" value={state.calc.dishCrownRadiusMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(v) => patchCalc({ dishCrownRadiusMm: v })} />
                <NumField label="Inside knuckle radius r (mm)" value={state.calc.dishKnuckleRadiusMm} disabled={!editable}
                  placeholder="e.g. 250" onChange={(v) => patchCalc({ dishKnuckleRadiusMm: v })} />
              </>
            )}
            {(state.calc.headType === "TORI_STANDARD") && (
              <NumField label="Inside knuckle radius r (mm, ≥ 6 % L)" value={state.calc.dishKnuckleRadiusMm} disabled={!editable}
                placeholder="optional geometry check" onChange={(v) => patchCalc({ dishKnuckleRadiusMm: v })} />
            )}
            {(state.calc.headType === "ELL_GENERAL") && (
              <NumField label="Shape factor K (UG-32(d), Table 1-4.1)" value={state.calc.dishEllipsoidK} disabled={!editable}
                placeholder="e.g. 1.54 — from D / 2h" onChange={(v) => patchCalc({ dishEllipsoidK: v })} />
            )}
            {(state.calc.headType === "FLAT") && (
              <NumField label="Flat-head factor C (UG-34)" value={state.calc.dishFlatC} disabled={!editable}
                placeholder="per attachment style" onChange={(v) => patchCalc({ dishFlatC: v })} />
            )}
            {(state.calc.headType === "CONICAL") && (
              <NumField label="Half apex angle α (degrees)" value={state.calc.dishApexAngleDeg} disabled={!editable}
                placeholder="e.g. 30" onChange={(v) => patchCalc({ dishApexAngleDeg: v })} />
            )}
          </div>
          {calcResult.dish ? <CalcStepsTable steps={calcResult.dish.steps} /> : (
            <p className="text-xs text-muted-foreground">
              Enter the design data above — the formula is selected by the head type ({RLA_HEAD_LABEL[state.calc.headType]}) and never interchanged.
            </p>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 4. Nozzle Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.nozzleMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.nozzleMinThickness", RLA_CALC_LABELS.nozzleMinThickness)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.nozzleMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, nozzleMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Nozzle details & design data are shown directly (client request):
              the default entry is always visible — no Add Nozzle step. */}
          {nozzleRows.map((n, idx) => {
            const res = calcResult.nozzles.find((x) => x.id === n.id);
            const isVirtual = n.id === VIRTUAL_NOZZLE_ID && state.calc.nozzles.length === 0;
            return (
              <div key={n.id} className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{n.label.trim() || `Nozzle ${idx + 1}`}</p>
                  {editable && !isVirtual && (
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600 hover:text-red-700"
                      onClick={() => void removeNozzle(n.id)}>
                      <Minus className="mr-1 h-3.5 w-3.5" /> Remove
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <NumField label="Label" value={n.label} disabled={!editable} placeholder="N1 (Inlet)"
                    onChange={(v) => void patchNozzle(n.id, { label: v })} />
                  <NumField label="Pipe OD (mm)" value={n.odMm} disabled={!editable} placeholder="e.g. 48.3"
                    onChange={(v) => void patchNozzle(n.id, { odMm: v })} />
                  <NumField label="Design thickness (mm)" value={n.designThickness} disabled={!editable} placeholder="e.g. 3.68"
                    onChange={(v) => void patchNozzle(n.id, { designThickness: v })} />
                  <NumField label="Table UG-45 t + CA — tb3 (mm)" value={n.tb3} disabled={!editable} placeholder="e.g. 3.22"
                    onChange={(v) => void patchNozzle(n.id, { tb3: v })} />
                  <NumField label="External-pressure t — tb2 (mm)" value={n.tb2} disabled={!editable} placeholder="0 when not established"
                    onChange={(v) => void patchNozzle(n.id, { tb2: v })} />
                </div>
                {res && <CalcStepsTable steps={res.steps} />}
              </div>
            );
          })}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 5. Shell Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.shellLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.shellLife", RLA_CALC_LABELS.shellLife)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.shellLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, shellLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Automatic linking (client request): t initial follows the
              shell design thickness; ST and the remaining life share the
              same latest t actual by model. */}
          <ReadingsGrid readings={state.calc.readingsShell} disabled={!editable} linkedInitial
            onChange={(patch) => patchCalcReadings("readingsShell", patch)} />
          {calcResult.shell ? <RatesSummary result={calcResult.shell} dp={2} /> : null}
          {calcResult.shell ? <CalcStepsTable steps={calcResult.shell.steps.filter((st) => st.label.includes("corrosion rate") || st.label.includes("remaining life") || st.label.includes("Remaining life") || st.label.includes("Half remaining"))} dp={2} /> : null}
          {/* Next inspection due — Month and Year selectors (client request):
              fast direct selection, no scrolling calendar, no day required. */}
          <div className="grid grid-cols-1 gap-2 sm:max-w-md">
            <Label className="text-xs">Next inspection due (Month and Year)</Label>
            <div className="rounded-md border bg-zinc-50 px-3 py-2 text-sm">
              {state.calc.nextInspectionMonth
                ? fmtMonthYearLabel(state.calc.nextInspectionMonth)
                : shellNextDue?.label ?? "—"}
              <span className="block text-[11px] font-normal text-muted-foreground">
                {state.calc.nextInspectionMonth
                  ? "Manually approved month"
                  : shellNextDue
                    ? shellNextDue.basis
                    : "Computed once the ½ remaining life and the inspection date are available"}
              </span>
            </div>
            <div className="flex gap-2">
              <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs" disabled={!editable}
                value={(state.calc.nextInspectionMonth ?? "").slice(5, 7)}
                onChange={(e) => patchCalc({ nextInspectionMonth: e.target.value
                  ? `${(state.calc.nextInspectionMonth ?? "").slice(0, 4) || String(new Date().getFullYear())}-${e.target.value}`
                  : "" })}>
                <option value="">Month…</option>
                {RLA_MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>)}
              </select>
              <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs" disabled={!editable}
                value={(state.calc.nextInspectionMonth ?? "").slice(0, 4)}
                onChange={(e) => patchCalc({ nextInspectionMonth: e.target.value
                  ? `${e.target.value}-${(state.calc.nextInspectionMonth ?? "").slice(5, 7) || "01"}`
                  : "" })}>
                <option value="">Year…</option>
                {Array.from({ length: 31 }, (_, i) => String(new Date().getFullYear() + i)).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
            {state.calc.nextInspectionMonth ? (
              <Button variant="ghost" size="sm" className="h-7 w-fit px-2 text-xs" disabled={!editable}
                onClick={() => patchCalc({ nextInspectionMonth: "" })}>
                Clear approved month (use computed date)
              </Button>
            ) : null}
            {/* Continuous automatic save status (client request) — "Saved"
                only after the database confirmed the write. */}
            <p className="text-[11px] text-muted-foreground" role="status" aria-live="polite">
              {autoSaveStatus === "saving"
                ? "Saving…"
                : autoSaveStatus === "saved"
                  ? "Saved — entries persist automatically"
                  : autoSaveStatus === "error"
                    ? <>Save failed — your entries are kept. <button type="button" className="font-medium underline" onClick={retryAutoSave}>Retry now</button></>
                    : null}
            </p>
          </div>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 6. Dish End Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.dishEndLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.dishEndLife", RLA_CALC_LABELS.dishEndLife)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.dishEndLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, dishEndLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <ReadingsGrid readings={state.calc.readingsDish} disabled={!editable}
            onChange={(patch) => patchCalcReadings("readingsDish", patch)} />
          {calcResult.dish ? <RatesSummary result={calcResult.dish} /> : null}
          {calcResult.dish ? <CalcStepsTable steps={calcResult.dish.steps.filter((st) => st.label.includes("corrosion rate") || st.label.includes("remaining life") || st.label.includes("Remaining life") || st.label.includes("Half remaining"))} /> : null}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 7. Nozzle Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.nozzleLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.nozzleLife", RLA_CALC_LABELS.nozzleLife)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.nozzleLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, nozzleLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Same nozzle rows as the thickness section — readings stay in
              sync automatically (client request: section opens directly). */}
          {nozzleRows.map((n, idx) => {
            const res = calcResult.nozzles.find((x) => x.id === n.id);
            return (
              <div key={n.id} className="space-y-3 rounded-md border p-3">
                <p className="text-sm font-semibold">{n.label.trim() || `Nozzle ${idx + 1}`}</p>
                <ReadingsGrid readings={n.readings} disabled={!editable}
                  onChange={(patch) => void patchNozzleReadings(n.id, patch)} />
                {res ? <RatesSummary result={res} /> : null}
              </div>
            );
          })}
        </CardContent>
      </Card>
      ) : null}
      </>
      ) : null}

      {/* ═══ INSPECTION PHOTOGRAPHS PAGE (section 8) ═══ */}
      {currentStep === photosStep ? (
        <Card>
          <CardHeader>
            <CardTitle>{numbered("photos", RLA_BODY_TITLES.photos)}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Upload the inspection photographs with captions — every photograph prints on its own
              page at its original aspect ratio, in the order shown here. Use the arrows to arrange
              the pages; replace or remove any photograph without touching the others.
            </p>
            {state.photos.length === 0 ? (
              <div className="rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-8 text-center">
                <ImagePlus className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">No photographs added yet.</p>
              </div>
            ) : null}
            {state.photos.map((ph, idx) => (
              <div key={ph.id} className="space-y-3 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Photograph {idx + 1}</p>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" className="h-7 px-2"
                      title="Move earlier in the report"
                      disabled={idx === 0 || !editable || photoBusy !== null}
                      onClick={() => movePhoto(ph.id, -1)}>↑</Button>
                    <Button size="sm" variant="outline" className="h-7 px-2"
                      title="Move later in the report"
                      disabled={idx === state.photos.length - 1 || !editable || photoBusy !== null}
                      onClick={() => movePhoto(ph.id, 1)}>↓</Button>
                  </div>
                </div>
                <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 220 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(ph.path)}&v=${imgBust}`}
                    alt={ph.caption || `Photograph ${idx + 1}`}
                    className="max-h-[420px] max-w-full object-contain"
                  />
                </div>
                {photoBusy === ph.id && (
                  <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working…
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label className="text-xs">Caption (printed directly below the photograph)</Label>
                  <Input value={ph.caption} disabled={!editable}
                    placeholder="e.g. General view of the shell external surface"
                    onChange={(e) =>
                      setState((s0) => ({
                        ...s0,
                        photos: s0.photos.map((p2) => (p2.id === ph.id ? { ...p2, caption: e.target.value.slice(0, 1000) } : p2)),
                      }))
                    } />
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <label className="cursor-pointer">
                    <input type="file" accept="image/*" className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadPhoto(ph, f);
                        e.target.value = "";
                      }} />
                    <Button size="sm" variant="outline" disabled={!editable || photoBusy !== null} asChild>
                      <span><RefreshCcw className="mr-2 h-4 w-4" /> Replace</span>
                    </Button>
                  </label>
                  <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                    disabled={!editable || photoBusy !== null}
                    onClick={() => void removePhoto(ph)}>
                    <Trash2 className="mr-2 h-4 w-4" /> Remove
                  </Button>
                </div>
              </div>
            ))}
            {editable ? (
              <div className="flex justify-end">
                <label className="cursor-pointer">
                  <input type="file" accept="image/*" className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadPhoto(null, f);
                      e.target.value = "";
                    }} />
                  <Button size="sm" variant="outline" disabled={photoBusy === "new"} asChild>
                    <span>
                      {photoBusy === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                      Add Photograph
                    </span>
                  </Button>
                </label>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* ═══ EQUIPMENT DRAWING PAGES (report section 1 — one drawing per PDF page) ═══ */}
      {currentStep >= drawingStart && currentStep < techDataStep && (() => {
        const idx = currentStep - drawingStart;
        const drawing = enabledDrawings[idx];
        if (!drawing) return null;
        return (
          <Card>
            <CardHeader className="!flex flex-row items-center justify-between gap-2">
              <CardTitle>1. Equipment Drawing — {drawing.heading.trim() || `Drawing ${idx + 1}`}</CardTitle>
              <RemoveSectionButton
                label={drawing.heading.trim() || `Drawing ${idx + 1}`}
                onClick={() => removeDrawing(drawing.id)}
              />
            </CardHeader>
            <CardContent className="space-y-4">
              {drawing.enabled === false ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  This drawing is excluded from the report — it will not appear in the PDF or the
                  Table of Contents. Restore it from the Removed sections panel below.
                </p>
              ) : null}
              <div className="space-y-1.5">
                <Label className="text-xs">Drawing heading (shown above the drawing)</Label>
                <Input
                  value={drawing.heading}
                  disabled={!editable}
                  placeholder="Drawing 1 — auto-numbered, editable"
                  onChange={(e) => updateDrawing(drawing.id, { heading: e.target.value })}
                />
              </div>
              {drawing.imagePath ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 260 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}&v=${imgBust}`}
                      alt={drawing.heading}
                      className="max-h-[480px] max-w-full object-contain"
                    />
                  </div>
                  {drawingBusy === drawing.id && (
                    <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…
                    </p>
                  )}
                  <div className="flex justify-center gap-2">
                    <label className="cursor-pointer">
                      <input type="file" accept="image/*" className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadDrawingImage(drawing.id, f);
                          e.target.value = "";
                        }} />
                      <Button size="sm" variant="outline" disabled={!editable || drawingBusy === drawing.id} asChild>
                        <span>
                          <RefreshCcw className="mr-2 h-4 w-4" /> Replace Drawing
                        </span>
                      </Button>
                    </label>
                    <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                      disabled={!editable || drawingBusy === drawing.id}
                      onClick={() => void clearDrawingImage(drawing.id)}>
                      <Trash2 className="mr-2 h-4 w-4" /> Remove Drawing
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  className="border-2 border-dashed border-zinc-300 rounded-md p-8 text-center cursor-pointer hover:border-amber-400 transition-colors"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f && editable) void uploadDrawingImage(drawing.id, f);
                  }}
                  onClick={() => {
                    if (!editable) return;
                    const input = document.createElement("input");
                    input.type = "file";
                    input.accept = "image/*";
                    input.onchange = (e) => {
                      const t = e.target as HTMLInputElement;
                      const f = t.files?.[0];
                      if (f) void uploadDrawingImage(drawing.id, f);
                    };
                    input.click();
                  }}
                >
                  <PenTool className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Drag and drop the drawing here, or click to select it from your desktop
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    One drawing per page · original aspect ratio preserved · up to 20 MB
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Caption (shown directly below the drawing)</Label>
                <Input
                  value={drawing.caption}
                  disabled={!editable}
                  placeholder="e.g. Shell course arrangement with marked CML locations"
                  onChange={(e) => updateDrawing(drawing.id, { caption: e.target.value })}
                />
              </div>
              {editable && (
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => void addDrawing()}>
                    <Plus className="mr-1.5 h-4 w-4" /> Add Drawing
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })()}

      {/* ── Removed sections (restore) ── */}
      {removedSections.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Removed sections</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {removedSections.map((r) => (
              <Button key={r.key} variant="outline" size="sm" className="h-8 text-xs" onClick={r.restore}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Restore &ldquo;{r.label}&rdquo;
              </Button>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* ── Wizard navigation — Previous / Save & Next on every page ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        {step > 1 ? (
          <Button variant="ghost" onClick={goPrevious} disabled={saving}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={exportPdf}>
            <Download className="mr-2 h-4 w-4" /> Export PDF
          </Button>
          <Button variant="outline" onClick={() => openRlaReport(report.id)}>
            Open Preview
          </Button>
          <Button onClick={() => void saveAll(false)} disabled={saving || !editable}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving || !editable || step >= lastStep}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
