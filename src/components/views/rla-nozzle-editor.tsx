"use client";
// ─── RLA Nozzle Remanent Life Calculation — editor ───
// Third Remnant Life Calculation section of the RLA (RLE) report, rendered
// immediately after the Dish End card (client-required order). Self-contained:
// loads its own blob (rlaNozzleCalc JSON), autosaves continuously and offers
// an explicit Save — the same continuous + explicit save pattern as the Shell
// and Dish End sections.
//
// ALWAYS AVAILABLE: the section needs no Add action — opening it shows the
// complete Design Data table. A report without stored nozzles gets ONE
// prepared entry (created only on that empty-blob path, never duplicated on
// refresh); reports with stored nozzles (one or many) load them untouched,
// and each entry still owns its design data and corrosion/remaining-life
// blocks — editing one nozzle never writes to another (per-entry immutable
// updates keyed by id). Delete removes exactly its own entry.
//
// NPS / Schedule / OD / nominal thickness are LINKED TO THE PIPING REFERENCE
// DATA (the verified ASME B36.10M pipe chart behind /api/pipe-standards — the
// same dataset the Piping UT module uses). Selecting a size auto-fills the
// reference OD, the standard-wall value (the Table UG-45 basis) and the
// schedule wall; every auto-filled field stays editable and manual edits are
// preserved (auto-fill happens only on a selection CHANGE, never on re-render).
//
// ALL numbers come from computeRlaNozzle (src/lib/rla-nozzle-calc.ts) — the
// same pure function the PDF and Word generators call. NO SAMPLE VALUES.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChevronDown, ChevronUp, Loader2, RefreshCw, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  NOZZLE_DIAMETER_UNITS,
  NOZZLE_PRESSURE_UNITS,
  NOZZLE_STRESS_UNITS,
  NOZZLE_THICKNESS_UNITS,
  NOZZLE_FORMULA_CITATION,
  TABLE_UG45_CITATION,
  UG16_B4_CITATION,
  UG16_B4_MIN_MM,
  computeRlaNozzle,
  fmtRla,
  fmtRlaMm,
  fmtRlaMpa,
  fmtRlaMonthYear,
  fmtRlaRate,
  fmtRlaYears,
  normalizeRlaNozzleCalc,
  type RlaNozzleCalcState,
  type RlaNozzleEntry,
} from "@/lib/rla-nozzle-calc";
import type { RlaShellCalcResult } from "@/lib/rla-shell-calc";
import { apiFetch } from "@/lib/api-client";

interface PipeRefItem {
  id: string;
  nominalSizeInch: string;
  schedule: string;
  wallThicknessMm: number;
  oD_mm?: number | null;
}

const EMPTY_ENTRY: RlaNozzleEntry = {
  id: "",
  design: {
    tag: "", location: "", nps: "", schedule: "", odMm: "", odUnit: "mm", nominalThicknessMm: "", nominalUnit: "mm",
    actualThicknessMm: "", actualUnit: "mm", insideDiameterMm: "", dUnit: "mm", insideRadiusMm: "", rUnit: "mm",
    corrodedInsideDiaMm: "", diUnit: "mm",
    designPressure: "", designPressureUnit: "MPa", allowableStress: "", allowableStressUnit: "MPa",
    jointEfficiency: "", corrosionAllowance: "", corrosionAllowanceUnit: "mm",
    externalShellThicknessMm: "", ug45TableOverrideMm: "", stdWallMm: "",
  },
  lt: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  st: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  actualThickness: "",
  nextInspectionMonth: "",
};

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function RlaNozzleEditor({
  reportId,
  shellResult,
  isEdit,
}: {
  reportId: string;
  /** The Shell section's computed result — the tb1 source (UG-45(b)). */
  shellResult: RlaShellCalcResult | null;
  isEdit: boolean;
}) {
  const [state, setState] = useState<RlaNozzleCalcState>({ nozzles: [] });
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [pipeItems, setPipeItems] = useState<PipeRefItem[]>([]);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [retryTick, setRetryTick] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const savedJsonRef = useRef<string>(JSON.stringify({ nozzles: [] }));
  const loadedIdRef = useRef<string>("");

  // ── piping reference data (shared dataset, loaded once) ──
  useEffect(() => {
    apiFetch<{ items: PipeRefItem[] }>("/api/pipe-standards")
      .then((r) => setPipeItems(Array.isArray(r.items) ? r.items : []))
      .catch(() => { /* reference lookup is optional — fields stay editable */ });
  }, []);

  // ── load the stored blob once per report ──
  useEffect(() => {
    if (!isEdit || !reportId) return;
    let cancelled = false;
    apiFetch<any>(`/api/pipeline-inspections/${reportId}`)
      .then((r) => {
        if (cancelled) return;
        let st = normalizeRlaNozzleCalc(r?.rlaNozzleCalc);
        // Autosave baseline = exactly what the server stores. When the
        // auto-prepared entry below is new, state ≠ baseline, so the
        // debounced autosave persists it once — no duplicate creation on
        // refresh (the blob then contains it and future opens load it).
        savedJsonRef.current = JSON.stringify(st);
        // The section is directly available without any Add action (client
        // request): when the report stores NO nozzles yet, ONE entry is
        // prepared automatically so the complete Design Data table shows on
        // open. Created ONLY on this empty-blob path — refreshing or
        // reopening never duplicates records, and reports that already
        // store nozzles (one or many) load them untouched.
        if (st.nozzles.length === 0) {
          st = {
            nozzles: [{
              ...EMPTY_ENTRY,
              id: "n1",
              design: { ...EMPTY_ENTRY.design, tag: "N1" },
            }],
          };
        }
        setState(st);
        loadedIdRef.current = reportId;
        setLoaded(true);
        // open the first nozzle so the section is never a wall of collapsed rows
        setOpenIds(st.nozzles.length > 0 ? [st.nozzles[0].id] : []);
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded(true);
          toast.error("Failed to load the Nozzle calculation data");
        }
      });
    return () => { cancelled = true; };
  }, [reportId, isEdit]);

  // ── continuous automatic saving (debounced, identical to Shell/Dish) ──
  useEffect(() => {
    if (!loaded || !isEdit || !reportId || loadedIdRef.current !== reportId) return;
    const json = JSON.stringify(state);
    if (json === savedJsonRef.current) return;
    const timer = setTimeout(async () => {
      setSaveStatus("saving");
      try {
        const res = await fetch(`/api/pipeline-inspections/${reportId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ rlaNozzleCalc: json }),
        });
        if (!res.ok) throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
        savedJsonRef.current = json;
        setSaveStatus("saved");
      } catch {
        setSaveStatus("error");
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [state, loaded, isEdit, reportId, retryTick]);

  const saveNow = useCallback(async () => {
    if (!reportId) return;
    setSaveStatus("saving");
    try {
      const json = JSON.stringify(state);
      const res = await fetch(`/api/pipeline-inspections/${reportId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ rlaNozzleCalc: json }),
      });
      if (!res.ok) throw new Error(await res.text().catch(() => `HTTP ${res.status}`));
      savedJsonRef.current = json;
      setSaveStatus("saved");
      toast.success("Nozzle calculation saved");
    } catch {
      setSaveStatus("error");
      toast.error("Failed to save the Nozzle calculation — click Retry");
    }
  }, [reportId, state]);

  // ── entry mutations — per-entry immutable updates only ──
  const deleteNozzle = (id: string) => {
    setState((s) => ({ ...s, nozzles: s.nozzles.filter((e) => e.id !== id) }));
    setOpenIds((o) => o.filter((x) => x !== id));
  };

  const updDesign = (id: string, k: keyof RlaNozzleEntry["design"], v: string) =>
    setState((s) => ({
      ...s,
      nozzles: s.nozzles.map((e) => (e.id === id ? { ...e, design: { ...e.design, [k]: v } } : e)),
    }));

  const updBlock = (id: string, blk: "lt" | "st", f: keyof RlaNozzleEntry["lt"], v: string) =>
    setState((s) => ({
      ...s,
      nozzles: s.nozzles.map((e) => {
        if (e.id !== id) return e;
        const next: RlaNozzleEntry = { ...e, [blk]: { ...e[blk], [f]: v } };
        // Same automatic workflow as Shell/Dish: the LT current measurement is
        // the source — the ST block mirrors it and the Remaining Life actual
        // thickness follows the latest reading.
        if (blk === "lt" && f === "currentThickness") {
          next.st = { ...e.st, currentThickness: v };
          next.actualThickness = v;
        }
        return next;
      }),
    }));

  const updEntry = (id: string, k: "actualThickness" | "nextInspectionMonth", v: string) =>
    setState((s) => ({
      ...s,
      nozzles: s.nozzles.map((e) => (e.id === id ? { ...e, [k]: v } : e)),
    }));

  // ── reference-data link: NPS / Schedule selection auto-fills OD, the
  //    standard-wall value (Table UG-45 basis) and the schedule wall ──
  const stdRowFor = (nps: string): PipeRefItem | null => {
    const size = pipeItems.find((p) => p.nominalSizeInch === nps && p.schedule === "STD")
      ?? pipeItems.find((p) => p.nominalSizeInch === nps && p.schedule === "SCH 40");
    return size ?? null;
  };
  const onNpsChange = (id: string, nps: string) => {
    const std = stdRowFor(nps);
    setState((s) => ({
      ...s,
      nozzles: s.nozzles.map((e) => {
        if (e.id !== id) return e;
        const d = { ...e.design, nps };
        if (std) {
          d.stdWallMm = String(std.wallThicknessMm);
          if (std.oD_mm != null) d.odMm = String(std.oD_mm);
          // keep the previously selected schedule wall when the schedule
          // still exists for the new size; otherwise clear the wall
          const schedRow = pipeItems.find((p) => p.nominalSizeInch === nps && p.schedule === e.design.schedule);
          d.nominalThicknessMm = schedRow ? String(schedRow.wallThicknessMm) : "";
        }
        return { ...e, design: d };
      }),
    }));
  };
  const onScheduleChange = (id: string, schedule: string) => {
    setState((s) => ({
      ...s,
      nozzles: s.nozzles.map((e) => {
        if (e.id !== id) return e;
        const row = pipeItems.find((p) => p.nominalSizeInch === e.design.nps && p.schedule === schedule);
        const d = { ...e.design, schedule };
        if (row) d.nominalThicknessMm = String(row.wallThicknessMm);
        return { ...e, design: d };
      }),
    }));
  };
  // D (inside diameter) change → R = D / 2 auto (still editable afterwards).
  const onInsideDiaChange = (id: string, v: string) => {
    setState((s) => ({
      ...s,
      nozzles: s.nozzles.map((e) => {
        if (e.id !== id) return e;
        const n = Number(v);
        const r = v.trim() !== "" && Number.isFinite(n) && n > 0 ? String(Math.round((n / 2) * 100) / 100) : "";
        return { ...e, design: { ...e.design, insideDiameterMm: v, insideRadiusMm: r } };
      }),
    }));
  };

  // ── computations — the exact pure model the PDF/Word use ──
  const results = useMemo(
    () => state.nozzles.map((e) => ({ entry: e, res: computeRlaNozzle(e, shellResult) })),
    [state, shellResult],
  );

  const schedulesFor = (nps: string): string[] =>
    Array.from(new Set(pipeItems.filter((p) => p.nominalSizeInch === nps).map((p) => p.schedule)));
  const sizes = useMemo(
    () => Array.from(new Set(pipeItems.map((p) => p.nominalSizeInch))).sort((a, b) => {
      const na = a.split(/[\s/]+/).map((x) => parseFloat(x));
      const nb = b.split(/[\s/]+/).map((x) => parseFloat(x));
      for (let i = 0; i < Math.max(na.length, nb.length); i++) {
        const va = na[i] ?? 0, vb = nb[i] ?? 0;
        if (va !== vb) return va - vb;
      }
      return 0;
    }),
    [pipeItems],
  );

  const th = "border border-zinc-300 bg-zinc-100 px-2 py-1.5 text-left text-xs font-semibold";
  const td = "border border-zinc-300 px-2 py-1";
  const inputCls = "h-8 border-amber-300 bg-[#FCF7E3] text-xs";
  const resultTd = (bold?: boolean) => `border border-zinc-300 px-2 py-1 text-xs ${bold ? "font-semibold" : ""}`;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">4.3 Nozzle – Remanent Life Calculation</CardTitle>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {saveStatus === "saving" && "Saving…"}
              {saveStatus === "saved" && "Saved"}
              {saveStatus === "error" && "Save failed"}
            </span>
            {saveStatus === "error" ? (
              <Button size="sm" variant="destructive" onClick={() => { setRetryTick((t) => t + 1); void saveNow(); }}>
                <RefreshCw className="mr-1 h-3.5 w-3.5" /> Retry
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => void saveNow()}>
                {saveStatus === "saving" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1 h-3.5 w-3.5" />}
                Save
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-md border bg-zinc-50 px-3 py-2">
          <p className="text-xs text-muted-foreground">
            Minimum required nozzle thickness per the reference nozzle formula {NOZZLE_FORMULA_CITATION}, combined with the
            UG-16(b)(4) and Table UG-45 requirements of ASME Section VIII, Division 1, UG-45 — the same controlled sequence as
            the Shell and Dish End sections. {UG16_B4_CITATION}. {TABLE_UG45_CITATION}. The final minimum required nozzle
            thickness already includes the corrosion allowance once — it is used as the retirement thickness and is never added
            again downstream. The corrosion allowance (CA) is displayed separately in the Design Data.
          </p>
        </div>

        {/* The complete Design Data table is always present — no Add action
            is needed (client request). Existing nozzles load from the saved
            report; a report without stored nozzles shows one prepared entry. */}

        {results.map(({ entry, res }, idx) => {
          const open = openIds.includes(entry.id);
          const title = `${entry.design.tag.trim() || `N${idx + 1}`}${entry.design.location.trim() ? ` — ${entry.design.location.trim()}` : ""}${entry.design.nps ? ` · ${entry.design.nps}" ${entry.design.schedule || ""}` : ""}`;
          return (
            <div key={entry.id} className="rounded-lg border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-zinc-50 px-3 py-2">
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-2 text-left text-sm font-semibold"
                  onClick={() => setOpenIds((o) => (open ? o.filter((x) => x !== entry.id) : [...o, entry.id]))}
                >
                  {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
                  <span className="truncate">{title}</span>
                  {res.tUg45 !== null && (
                    <span className="ml-1 shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-800">
                      tUG-45 {fmtRlaMm(res.tUg45)}
                    </span>
                  )}
                </button>
                <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" onClick={() => deleteNozzle(entry.id)}>
                  <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
                </Button>
              </div>

              {open && (
                <div className="space-y-4 p-3">
                  {/* ─── A. NOZZLE DETAILS AND DESIGN DATA ─── */}
                  <div className="space-y-2">
                    <Label className="text-sm font-semibold">Nozzle Details and Design Data</Label>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr>{["Parameter", "Symbol", "Value", "Unit"].map((h, i) => (
                            <th key={h} className={`${th} ${i >= 2 ? "w-[22%]" : ""}`}>{h}</th>
                          ))}</tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className={td}>Nozzle Identification</td><td className={`${td} font-mono`}>—</td>
                            <td className={td} colSpan={2}>
                              <Input className={inputCls} value={entry.design.tag} placeholder="e.g. N1"
                                onChange={(e) => updDesign(entry.id, "tag", e.target.value)} />
                            </td>
                          </tr>
                          <tr>
                            <td className={td}>Nozzle Type / Location</td><td className={`${td} font-mono`}>—</td>
                            <td className={td} colSpan={2}>
                              <Input className={inputCls} value={entry.design.location} placeholder="e.g. Inlet / Outlet / Safety Valve"
                                onChange={(e) => updDesign(entry.id, "location", e.target.value)} />
                            </td>
                          </tr>
                          <tr>
                            <td className={td}>Nozzle Diameter (NPS)</td><td className={`${td} font-mono`}>NPS</td>
                            <td className={td}>
                              <select className={`${inputCls} w-full rounded-md border px-1`}
                                value={entry.design.nps} onChange={(e) => onNpsChange(entry.id, e.target.value)}>
                                <option value="">— select from pipe reference —</option>
                                {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                            </td>
                            <td className={`${td} text-center`}>inch</td>
                          </tr>
                          <tr>
                            <td className={td}>Nozzle Schedule</td><td className={`${td} font-mono`}>—</td>
                            <td className={td}>
                              <select className={`${inputCls} w-full rounded-md border px-1`}
                                value={entry.design.schedule} onChange={(e) => onScheduleChange(entry.id, e.target.value)}>
                                <option value="">— select schedule —</option>
                                {schedulesFor(entry.design.nps).map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                            </td>
                            <td className={`${td} text-center`}>—</td>
                          </tr>
                          {([
                            ["Nozzle Outside Diameter", "OD", "odMm", NOZZLE_DIAMETER_UNITS, "odUnit"] as const,
                            ["Nozzle Nominal Thickness", "t_nom", "nominalThicknessMm", NOZZLE_THICKNESS_UNITS, "nomUnit"] as const,
                            ["Actual Measured Thickness", "t_act", "actualThicknessMm", NOZZLE_THICKNESS_UNITS, "actUnit"] as const,
                            ["Nozzle Inside Diameter", "D", "insideDiameterMm", NOZZLE_DIAMETER_UNITS, "dUnit"] as const,
                            ["Nozzle Inside Radius", "R = D / 2", "insideRadiusMm", NOZZLE_DIAMETER_UNITS, "rUnit"] as const,
                            ["Maximum Corroded Inside Diameter", "Di", "corrodedInsideDiaMm", NOZZLE_DIAMETER_UNITS, "diUnit"] as const,
                            ["Design Pressure", "P", "designPressure", NOZZLE_PRESSURE_UNITS, "designPressureUnit"] as const,
                            ["Allowable Stress", "S", "allowableStress", NOZZLE_STRESS_UNITS, "allowableStressUnit"] as const,
                            ["Corrosion Allowance", "CA", "corrosionAllowance", NOZZLE_THICKNESS_UNITS, "corrosionAllowanceUnit"] as const,
                          ]).map(([param, sym, key, units, unitKey]) => (
                            <tr key={key}>
                              <td className={td}>{param}</td>
                              <td className={`${td} font-mono`}>{sym}</td>
                              <td className={td}>
                                <Input className={inputCls} type="number" step="0.01" min="0"
                                  value={entry.design[key]}
                                  onChange={(e) => key === "insideDiameterMm"
                                    ? onInsideDiaChange(entry.id, e.target.value)
                                    : updDesign(entry.id, key, e.target.value)} />
                              </td>
                              <td className={`${td} text-center`}>
                                <select className={`${inputCls} w-full rounded-md border px-1`}
                                  value={entry.design[unitKey as keyof typeof entry.design] as string}
                                  onChange={(e) => updDesign(entry.id, unitKey as keyof RlaNozzleEntry["design"], e.target.value)}>
                                  {units.map((u) => <option key={u} value={u}>{u}</option>)}
                                </select>
                              </td>
                            </tr>
                          ))}
                          <tr>
                            <td className={td}>Weld Joint Efficiency</td><td className={`${td} font-mono`}>E</td>
                            <td className={td}>
                              <Input className={inputCls} type="number" step="0.01" min="0" max="1"
                                value={entry.design.jointEfficiency}
                                onChange={(e) => updDesign(entry.id, "jointEfficiency", e.target.value)} />
                            </td>
                            <td className={`${td} text-center`}><span className="text-xs text-muted-foreground">—</span></td>
                          </tr>
                          <tr>
                            <td className={td}>Standard Wall (STD) Nominal Thickness — Table UG-45 basis</td>
                            <td className={`${td} font-mono`}>t_STD</td>
                            <td className={`${td} text-xs`}>{entry.design.stdWallMm || "—"}</td>
                            <td className={`${td} text-center`}><span className="text-xs text-muted-foreground">mm</span></td>
                          </tr>
                          <tr>
                            <td className={td}>Shell Min. Required Thickness — External Pressure (UG-28), optional</td>
                            <td className={`${td} font-mono`}>tb2 in</td>
                            <td className={td}>
                              <Input className={inputCls} type="number" step="0.01" min="0"
                                value={entry.design.externalShellThicknessMm} placeholder="empty = no external pressure design"
                                onChange={(e) => updDesign(entry.id, "externalShellThicknessMm", e.target.value)} />
                            </td>
                            <td className={`${td} text-center`}><span className="text-xs text-muted-foreground">mm</span></td>
                          </tr>
                          <tr>
                            <td className={td}>Table UG-45 Base Value Override, optional</td>
                            <td className={`${td} font-mono`}>t_UG45tbl</td>
                            <td className={td}>
                              <Input className={inputCls} type="number" step="0.01" min="0"
                                value={entry.design.ug45TableOverrideMm} placeholder={`empty = auto (${fmtRla(res.tb3Base ?? null)} mm)`}
                                onChange={(e) => updDesign(entry.id, "ug45TableOverrideMm", e.target.value)} />
                            </td>
                            <td className={`${td} text-center`}><span className="text-xs text-muted-foreground">mm</span></td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {res.designError && (
                      <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-800">{res.designError}</p>
                    )}
                  </div>

                  {/* ─── B. UG-16(b) / UG-45 THICKNESS ASSESSMENT ─── */}
                  <div className="space-y-2">
                    <Label className="text-sm font-semibold">UG-16(b) and UG-45 Thickness Assessment</Label>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr>{["Step", "Description", "Value", "Unit"].map((h, i) => (
                            <th key={h} className={`${th} ${i === 0 ? "w-[6%]" : i === 2 ? "w-[20%]" : i === 3 ? "w-[10%]" : ""}`}>{h}</th>
                          ))}</tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td className={resultTd()}>1</td>
                            <td className={resultTd()}>Minimum Required Nozzle Thickness (tn) — {NOZZLE_FORMULA_CITATION.split("—")[0]}</td>
                            <td className={resultTd(true)}>{fmtRla(res.tn)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>2</td>
                            <td className={resultTd()}>Required Minimum Thickness — UG-16(b)(4) ({UG16_B4_CITATION})</td>
                            <td className={resultTd(true)}>{fmtRla(res.ug16b4)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>3</td>
                            <td className={resultTd()}>Minimum Required Thickness (ta) = max(tn, UG-16(b)(4)) + CA</td>
                            <td className={resultTd(true)}>{fmtRla(res.ta)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>4</td>
                            <td className={resultTd()}>
                              Minimum Required Thickness of Shell (Internal Pressure) — tb1 = max(t_shell UG-27(c)(1), UG-16(b)(4)) + CA
                              {!res.tb1Available && " — Shell Design Data missing"}
                            </td>
                            <td className={resultTd(true)}>{res.tb1Available ? fmtRla(res.tb1) : "—"}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>5</td>
                            <td className={resultTd()}>Minimum Required Thickness of Shell (External Pressure) — tb2 (UG-28) + CA</td>
                            <td className={resultTd(true)}>{res.tb2Applicable ? fmtRla(res.tb2) : "N/A"}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>6</td>
                            <td className={resultTd()}>
                              Thickness Given in Table UG-45 (+ CA) — tb3
                              {res.tb3Basis === "auto" && " (auto: 0.875 × STD wall from the pipe reference)"}
                              {res.tb3Basis === "override" && " (manually entered)"}
                            </td>
                            <td className={resultTd(true)}>{fmtRla(res.tb3)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>7</td>
                            <td className={resultTd()}>Determine tb = min[tb3, max(tb1, tb2)]{!res.tb2Applicable ? " — tb2 N/A → min[tb3, tb1]" : ""}</td>
                            <td className={resultTd(true)}>{fmtRla(res.tb)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={resultTd()}>8</td>
                            <td className={resultTd()}>Final Minimum Required Thickness — UG-45 = max(ta, tb) — retirement thickness (CA already included)</td>
                            <td className={resultTd(true)}>{fmtRla(res.tUg45)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {res.tn !== null && res.tUg45 !== null ? (
                      <p className="text-xs text-muted-foreground">
                        tn = (P × D) / (2 × (S × E + P)) = ({fmtRla(res.P)} × {fmtRla(res.D)}) / (2 × ({fmtRla(res.S)} × {fmtRla(res.E)} + {fmtRla(res.P)})) = {fmtRla(res.tn)} mm ·
                        ta = max({fmtRla(res.tn)}, {fmtRla(res.ug16b4)}) + CA = {fmtRla(res.ta)} mm ·
                        tb = min[tb3, max(tb1, tb2)] = {fmtRla(res.tb)} mm ·
                        tUG-45 = max(ta, tb) = {fmtRla(res.tUg45)} mm
                      </p>
                    ) : null}
                    {res.tbError && (
                      <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-800">{res.tbError}</p>
                    )}
                  </div>

                  {/* ─── C. CORROSION RATE DETERMINATION ─── */}
                  <div className="space-y-2">
                    <Label className="text-sm font-semibold">Corrosion Rate Determination – Nozzle</Label>
                    <p className="text-xs text-muted-foreground">
                      CR = (reference thickness − current thickness) / time interval, in mm/year. The time interval is computed
                      automatically from the two inspection dates — dates and readings are never generated.
                    </p>
                    {(["lt", "st"] as const).map((blk) => {
                      const label = blk === "lt" ? "A. Long-Term Corrosion Rate (LT)" : "B. Short-Term Corrosion Rate (ST)";
                      const b = entry[blk];
                      const r = res[blk];
                      const rows: Array<[string, string]> = [
                        [blk === "lt" ? "Initial inspection date" : "Previous inspection date", b.referenceDate || "—"],
                        [blk === "lt" ? "Initial measured thickness" : "Previous measured thickness", b.referenceThickness ? `${b.referenceThickness} mm` : "—"],
                        ["Current inspection date", b.currentDate || "—"],
                        ["Current measured thickness", b.currentThickness ? `${b.currentThickness} mm` : "—"],
                        ["Time interval", r.intervalYears === null ? "—" : `${r.intervalYears.toFixed(2)} years`],
                        [blk === "lt" ? "Corrosion rate CR(LT)" : "Corrosion rate CR(ST)", r.rate === null ? "—" : `${r.rate.toFixed(2)} mm/year`],
                      ];
                      return (
                        <div key={blk} className="space-y-2">
                          <Label className="text-xs font-semibold">{label}</Label>
                          <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-sm">
                              <tbody>
                                {rows.map(([k, v], i) => (
                                  <tr key={k}>
                                    <td className={`${td} w-1/2 bg-zinc-50 font-medium`}>{k}</td>
                                    {i < 4 ? (
                                      <td className={td}>
                                        <Input className={inputCls}
                                          type={i % 2 === 0 ? "date" : "number"} step="0.01" min="0"
                                          value={i % 2 === 0
                                            ? (i === 0 ? b.referenceDate : i === 2 ? b.currentDate : "")
                                            : (i === 1 ? b.referenceThickness : b.currentThickness)}
                                          onChange={(e) => updBlock(entry.id, blk,
                                            i === 0 ? "referenceDate" : i === 1 ? "referenceThickness" : i === 2 ? "currentDate" : "currentThickness",
                                            e.target.value)} />
                                      </td>
                                    ) : (
                                      <td className={`${td} text-xs font-semibold`}>{v}</td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {r.error && <p className="text-xs text-red-700">{r.error}</p>}
                          {r.warning && <p className="text-xs text-amber-700">{r.warning}</p>}
                        </div>
                      );
                    })}
                  </div>

                  {/* ─── D. REMAINING LIFE CALCULATION ─── */}
                  <div className="space-y-2">
                    <Label className="text-sm font-semibold">Remaining Life Calculation – Nozzle</Label>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <tbody>
                          <tr>
                            <td className={`${td} w-1/2 bg-zinc-50 font-medium`}>Current actual nozzle thickness</td>
                            <td className={td}>
                              <Input className={inputCls} type="number" step="0.01" min="0" value={entry.actualThickness}
                                onChange={(e) => updEntry(entry.id, "actualThickness", e.target.value)} />
                            </td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Final minimum required nozzle thickness (UG-45)</td>
                            <td className={`${td} text-xs font-semibold`}>{fmtRla(res.tUg45)}</td>
                            <td className={`${td} text-center`}>mm</td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Selected corrosion rate</td>
                            <td className={`${td} text-xs`} colSpan={2}>
                              {res.selectedRate === null ? "—" : res.selectedRate === "LT" ? "Long-Term Corrosion Rate (LT)" : "Short-Term Corrosion Rate (ST)"}
                              {res.selectedRateValue !== null && ` — ${fmtRlaRate(res.selectedRateValue)} (the higher corrosion rate, selected automatically)`}
                            </td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Remaining Life RL = (T_actual − T_required) / CR</td>
                            <td className={`${td} text-xs font-semibold`} colSpan={2}>{fmtRlaYears(res.remainingLife)}</td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Half Remaining Life HL = RL / 2</td>
                            <td className={`${td} text-xs font-semibold`} colSpan={2}>{fmtRlaYears(res.halfLife)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {res.lifeError && <p className="text-xs text-red-700">{res.lifeError}</p>}
                  </div>

                  {/* ─── E. INSPECTION RECOMMENDATION ─── */}
                  <div className="space-y-2">
                    <Label className="text-sm font-semibold">Inspection Recommendation – Nozzle</Label>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-sm">
                        <tbody>
                          <tr>
                            <td className={`${td} w-1/2 bg-zinc-50 font-medium`}>Remaining life</td>
                            <td className={`${td} text-xs`}>{fmtRlaYears(res.remainingLife)}</td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Half remaining life</td>
                            <td className={`${td} text-xs`}>{fmtRlaYears(res.halfLife)}</td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Inspection interval applied</td>
                            <td className={`${td} text-xs`}>
                              {res.intervalAppliedYears === null ? "—" : `${res.intervalAppliedYears.toFixed(2)} years${res.nextDueBasis ? ` — ${res.nextDueBasis}` : ""}`}
                            </td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Next inspection due date</td>
                            <td className={`${td} text-xs font-semibold`}>
                              {res.nextDue === null ? "—" : `${res.nextDueLabel ?? res.nextDue}${res.nextDueSource === "manual" ? " (manually approved month)" : ""}`}
                            </td>
                          </tr>
                          <tr>
                            <td className={`${td} bg-zinc-50 font-medium`}>Override — Next inspection due (Month and Year)</td>
                            <td className={td}>
                              <Input className={inputCls} type="month" value={entry.nextInspectionMonth}
                                onChange={(e) => updEntry(entry.id, "nextInspectionMonth", e.target.value)} />
                              {entry.nextInspectionMonth && (
                                <p className="mt-1 text-xs text-muted-foreground">Display: {fmtRlaMonthYear(entry.nextInspectionMonth)}</p>
                              )}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {res.nextDue === null && (
                      <p className="text-xs text-muted-foreground">
                        The next inspection due date is computed once the remaining life and the current inspection date of the
                        selected rate are available — no date is assumed.
                      </p>
                    )}
                  </div>

                  {res.warnings.length > 0 && (
                    <div className="space-y-1">
                      {res.warnings.map((w, i) => (
                        <p key={i} className={`rounded border px-2 py-1 text-xs ${w.startsWith("RETIREMENT") ? "border-red-300 bg-red-50 text-red-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
                          {w}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void saveNow()}>
            {saveStatus === "saving" ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1 h-3.5 w-3.5" />}
            Save Nozzles
          </Button>
          <span className="text-xs text-muted-foreground">
            UG-16(b)(4) minimum {UG16_B4_MIN_MM} mm · saving one nozzle never modifies another — every entry updates itself
            independently.
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
