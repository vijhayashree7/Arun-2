// ─── Shared report-summary helpers (employee + admin dashboards) ───
// ONE source of truth for "all reports by / of a user" across every report
// family: UT Pipeline (+ Vessel / Tank / Weld Scan / DPT / MPT report
// types), Metro, VBT, ECT and RFET. Each family keeps its own table,
// so the helper queries all six, normalises every row to the same shape and
// sorts by the record's own timestamps — newest first.
//
// Status counts and dashboard lists built here stay synchronized with the
// database: no duplicates are created and no previously generated report is
// hidden (the Report History view uses the same rows).

import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";

export type SummaryModule = "PIPELINE" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV";

export interface SummaryRow {
  module: SummaryModule;
  id: string;
  reportNumber: string;
  reportType: string;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  /** Last submit-for-review timestamp (set by the submit actions). */
  submittedAt: string | null;
  updatedAt: string;
  createdAt: string;
  client: { id: string; name: string };
  plant: { id: string; name: string; location: string | null } | null;
  location: string | null;
  pipelineDescription: string | null;
  reviewComments: string | null;
  returnedAt: string | null;
  returnedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  /** Pipeline family stores the approver as `approver`, the other families
      as `approvedBy` — normalised to one field here. */
  approver: { id: string; name: string } | null;
  inspector: { id: string; name: string };
  isDemo?: boolean;
}

const ISO = (v: Date | string | null | undefined): string | null => {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
};

/** Fetch the user's (or all) report rows from every family, normalised and
    pre-sorted newest first (updatedAt → createdAt → inspectionDate). */
export async function fetchSummaryRows(
  /** Same filter applied to every family (e.g. `{ inspectorId: me }` for
      the employee view, `{}` for the admin view). */
  where: Record<string, unknown> | undefined,
): Promise<SummaryRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: SummaryRow[] = [];

  const push = (module: SummaryModule, list: Record<string, unknown>[], map: (r: Record<string, any>) => SummaryRow) => {
    for (const r of list) rows.push(map(r));
  };

  const [pipeline, metro, vbt, ect, rfet, hardness, utGov] = await Promise.all([
    db.pipelineInspection.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
    db.metroInspection.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
    db.vbtInspection.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
    db.ectInspection.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
    db.rfetInspection.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
    db.hardnessInspection.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
    db.utGovReport.findMany({
      where: where as never,
      orderBy: { updatedAt: "desc" },
      include: {
        client: { select: { id: true, name: true } },
        plant: { select: { id: true, name: true, location: true } },
        inspector: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        returnedBy: { select: { id: true, name: true } },
      },
    }),
  ]);

  const base = (r: Record<string, any>) => ({
    reportNumber: String(r.reportNumber ?? ""),
    reportType: String(r.reportType ?? ""),
    status: String(r.status ?? "Draft"),
    revisionNumber: Number(r.revisionNumber ?? 1),
    inspectionDate: ISO(r.inspectionDate) ?? "",
    submittedAt: ISO(r.submittedAt),
    updatedAt: ISO(r.updatedAt) ?? "",
    createdAt: ISO(r.createdAt) ?? "",
    client: r.client ?? { id: "", name: "—" },
    plant: r.plant ?? null,
    location: (r.location as string | null | undefined) ?? null,
    reviewComments: (r.reviewComments as string | null | undefined) ?? null,
    returnedAt: ISO(r.returnedAt),
    returnedBy: r.returnedBy ?? null,
    approvedAt: ISO(r.approvedAt),
    inspector: r.inspector ?? { id: "", name: "—" },
  });

  push("PIPELINE", pipeline as unknown as Record<string, unknown>[], (r) => ({
    module: "PIPELINE",
    id: String(r.id),
    ...base(r),
    approver: (r.approver as { id: string; name: string } | null) ?? null,
    pipelineDescription: (r.pipelineDescription as string | null | undefined) ?? null,
    isDemo: Boolean(r.isDemo),
  }));
  push("METRO", metro as unknown as Record<string, unknown>[], (r) => ({
    module: "METRO",
    id: String(r.id),
    ...base(r),
    approver: (r.approvedBy as { id: string; name: string } | null) ?? null,
    pipelineDescription: null,
  }));
  push("VBT", vbt as unknown as Record<string, unknown>[], (r) => ({
    module: "VBT",
    id: String(r.id),
    ...base(r),
    approver: (r.approvedBy as { id: string; name: string } | null) ?? null,
    pipelineDescription: null,
  }));
  push("ECT", ect as unknown as Record<string, unknown>[], (r) => ({
    module: "ECT",
    id: String(r.id),
    ...base(r),
    approver: (r.approvedBy as { id: string; name: string } | null) ?? null,
    pipelineDescription: null,
  }));
  push("RFET", rfet as unknown as Record<string, unknown>[], (r) => ({
    module: "RFET",
    id: String(r.id),
    ...base(r),
    approver: (r.approvedBy as { id: string; name: string } | null) ?? null,
    pipelineDescription: null,
  }));
  push("HARDNESS", hardness as unknown as Record<string, unknown>[], (r) => ({
    module: "HARDNESS",
    id: String(r.id),
    ...base(r),
    approver: (r.approvedBy as { id: string; name: string } | null) ?? null,
    pipelineDescription: null,
  }));
  push("UTGOV", utGov as unknown as Record<string, unknown>[], (r) => ({
    module: "UTGOV",
    id: String(r.id),
    ...base(r),
    approver: (r.approvedBy as { id: string; name: string } | null) ?? null,
    pipelineDescription: null,
  }));

  rows.sort((a, b) => {
    const ta = Date.parse(a.updatedAt) || Date.parse(a.createdAt) || Date.parse(a.inspectionDate) || 0;
    const tb = Date.parse(b.updatedAt) || Date.parse(b.createdAt) || Date.parse(b.inspectionDate) || 0;
    return tb - ta || a.id.localeCompare(b.id);
  });
  return rows;
}

export const SUMMARY_STATUS_KEYS = [
  "Draft",
  "Submitted for Review",
  "Returned for Revision",
  "Approved",
  "Changes Pending Review",
] as const;

export type SummaryCounts = Record<(typeof SUMMARY_STATUS_KEYS)[number], number> & { total: number };

export function summarizeStatuses(rows: SummaryRow[]): SummaryCounts {
  const counts = {
    Draft: 0,
    "Submitted for Review": 0,
    "Returned for Revision": 0,
    Approved: 0,
    "Changes Pending Review": 0,
    total: rows.length,
  } as SummaryCounts;
  for (const r of rows) {
    if (r.status in counts && r.status !== "total") {
      counts[r.status as (typeof SUMMARY_STATUS_KEYS)[number]] += 1;
    }
  }
  return counts;
}

/** Newest-first merged sublist filtered by status. */
export function summaryList(rows: SummaryRow[], statuses: string[], take: number): SummaryRow[] {
  const filtered = statuses.includes("*")
    ? rows
    : rows.filter((r) => statuses.includes(r.status));
  return filtered.slice(0, take);
}
