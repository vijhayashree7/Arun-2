"use client";

import {
  Building2,
  ScrollText,
  ShieldCheck,
  LogOut,
  HardHat,
  History,
  Users,
  KeyRound,
  FilePlus2,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useAppStore, type ViewKey } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// All sidebar items. Each item declares which dashboard roles can see it.
// ADMIN sees everything; EMPLOYEE sees only their own dashboard and reports.
//
// NOTE: Equipment Master (and its CSV Import/Export + equipment Inspections
// views) was intentionally REMOVED from this application. Do NOT re-add
// those navigation items. The navigation contains only report-workflow
// sections with clear, non-duplicated purposes:
//   • Report History  — previously created / submitted / approved reports
//   • Employees, Clients & Plants, Audit Log — admin tools
//
// NOTE: The Pipe Standards management page was removed from the Admin Site
// (no sidebar item, no view). The PipeStandard database table, its seeded
// reference data and the /api/pipe-standards endpoints are PRESERVED — the
// piping report workflow still reads nominal wall thickness values from
// them. Do not re-add the admin navigation item.
const NAV: Array<{
  key: ViewKey;
  label: string;
  icon: React.ElementType;
  roles: Array<"ADMIN" | "EMPLOYEE">;
}> = [
  // Admin's own dashboard
  { key: "admin-dashboard", label: "Admin Dashboard", icon: ShieldCheck, roles: ["ADMIN"] },
  // Employee's own dashboard
  { key: "employee-dashboard", label: "My Dashboard", icon: HardHat, roles: ["EMPLOYEE"] },
  // Report History (Piping + Vessel reports; draft → review → approved).
  // Single report section — there is deliberately no duplicate report nav item.
  { key: "pipeline-reports", label: "Report History", icon: History, roles: ["ADMIN", "EMPLOYEE"] },
  // New Inspection Report (permanent third nav item, client request):
  // opens the equipment / report-type selection screen for creating a new
  // report. Available to both roles immediately after login.
  { key: "pipeline-report-type-selector", label: "New Inspection Report", icon: FilePlus2, roles: ["ADMIN", "EMPLOYEE"] },
  // Admin-only views
  { key: "employees", label: "Employees", icon: Users, roles: ["ADMIN"] },
  { key: "clients", label: "Clients & Plants", icon: Building2, roles: ["ADMIN"] },
  { key: "audit-logs", label: "Audit Log", icon: ScrollText, roles: ["ADMIN"] },
];

// Expandable categories under the "New Inspection Report" sidebar item —
// THE SHARED CONFIGURATION (src/lib/report-categories.ts), the same list
// the New Inspection Report selector page renders as its category cards.
// One source of truth: a category added/renamed here appears in both
// places automatically. Selecting one navigates to that category's report
// selection page directly.
import { REPORT_CATEGORIES, type ReportCategoryKey } from "@/lib/report-categories";

export function AppSidebar() {
  const { view, setView, user, setUser, goToMyDashboard, openNewInspectionCategory, pendingSelectorEquipment } = useAppStore();
  // ── Active report mapping (client request): the currently opened report
  //    module is highlighted in the sidebar. Dedicated modules map their
  //    own editor/detail views; the shared pipeline modules (Piping,
  //    Vessel, Tank, Metro, RLA) highlight while their category is selected
  //    on the report-type selector screen.
  const ACTIVE_CATEGORY_VIEWS: Partial<Record<ReportCategoryKey, string[]>> = {
    VBT: ["vbt-report-form", "vbt-report-detail"],
    ECT: ["ect-report-form", "ect-report-detail"],
    RFET: ["rfet-report-form", "rfet-report-detail"],
    HARDNESS: ["hardness-report-form", "hardness-report-detail"],
    UTGOV: ["ut-gov-report-form", "ut-gov-report-detail"],
    RLE: ["rla-report-form", "rla-report-detail"],
    BORES: ["borescope-report-form", "borescope-report-detail"],
    HOSE: ["hosescope-report-form", "hosescope-report-detail"],
    TANKRLA: ["tank-rla-report-form", "tank-rla-report-detail"],
  };
  const categoryActive = (key: ReportCategoryKey): boolean =>
    (view === "pipeline-report-type-selector" && pendingSelectorEquipment === key) ||
    (ACTIVE_CATEGORY_VIEWS[key] ?? []).includes(view);
  // "New Inspection Report" expandable category menu (client request):
  // the main item still opens the selection screen; the chevron toggles
  // the category submenu. It auto-expands while the selection screen is
  // open so the active location stays visible.
  const [newReportExpanded, setNewReportExpanded] = useState(false);
  useEffect(() => {
    if (view === "pipeline-report-type-selector") setNewReportExpanded(true);
  }, [view]);

  // ── Set Password (Google-only accounts) ──
  // Shown when the signed-in account has no password yet (registered
  // via Google, passwordSet=false). After setting one, both Google
  // sign-in and email/password sign-in work for the account.
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError(null);
    if (pw.length < 8) {
      setPwError("Password must be at least 8 characters long.");
      return;
    }
    if (pw !== pw2) {
      setPwError("The two passwords do not match.");
      return;
    }
    setPwBusy(true);
    try {
      const res = await fetch("/api/auth/set-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ newPassword: pw }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error ?? "Could not set the password.");
      }
      setUser({ ...user!, passwordSet: true });
      setPwOpen(false);
      setPw("");
      setPw2("");
    } catch (err) {
      setPwError(err instanceof Error ? err.message : "Could not set the password.");
    } finally {
      setPwBusy(false);
    }
  }
  if (!user) return null;
  const visibleNav = NAV.filter((n) => n.roles.includes(user.dashboardRole));

  return (
    // Premium industrial-tech sidebar: deep navy → charcoal gradient with a
    // restrained cyan glow. Complements the report-category cards without
    // reusing their photo.
    <aside className="relative flex h-screen w-64 shrink-0 flex-col overflow-hidden border-r border-white/10 bg-gradient-to-b from-[#0e2138] via-[#0a1729] to-[#060d1a] text-sidebar-foreground">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(360px 190px at 85% -6%, rgba(56,150,220,0.16), transparent 70%)",
        }}
      />
      {/* Brand — official ArunTech logo (exact image, aspect preserved) */}
      <div className="relative z-10 flex items-center gap-3 border-b border-white/10 px-5 py-5">
        <button
          onClick={goToMyDashboard}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/95 shadow-[0_2px_12px_rgba(56,150,220,0.28)] ring-1 ring-white/40 transition-opacity hover:opacity-90"
          title="Back to dashboard"
        >
          <img
            src="/aruntech-logo.png"
            alt="ArunTech logo"
            width={170}
            height={222}
            className="h-9 w-auto object-contain"
          />
        </button>
        <div className="flex min-w-0 flex-col">
          <span className="text-[15px] font-bold tracking-tight leading-tight text-white">
            ArunTech
          </span>
          <span className="mt-0.5 text-[11px] font-medium leading-tight text-sky-100/60">
            Inspection Report Automation
          </span>
        </div>
      </div>

      {/* Nav */}
      <nav className="relative z-10 flex-1 overflow-y-auto px-3 py-4">
        <ul className="space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = view === item.key;
            const isNewReport = item.key === "pipeline-report-type-selector";
            return (
              <li key={item.key}>
                <div className={cn(isNewReport && "flex items-center gap-1")}>
                  <button
                    onClick={() => setView(item.key)}
                    className={cn(
                      "relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-200",
                      isNewReport && "flex-1",
                      active
                        ? "bg-gradient-to-r from-sky-400/[0.16] to-sky-400/[0.04] font-semibold text-white ring-1 ring-sky-300/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                        : "text-sidebar-foreground/75 hover:bg-white/[0.06] hover:text-white",
                    )}
                  >
                    {active && (
                      <span aria-hidden className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-sidebar-primary shadow-[0_0_10px_rgba(103,232,249,0.55)]" />
                    )}
                    <Icon className="h-[18px] w-[18px] shrink-0" />
                    <span>{item.label}</span>
                  </button>
                  {isNewReport && (
                    <button
                      type="button"
                      aria-label={newReportExpanded ? "Collapse report categories" : "Expand report categories"}
                      aria-expanded={newReportExpanded}
                      onClick={() => setNewReportExpanded((v) => !v)}
                      className="shrink-0 rounded-lg p-2 text-sidebar-foreground/70 transition-colors duration-200 hover:bg-white/[0.06] hover:text-white"
                    >
                      {newReportExpanded ? <ChevronDown className="h-[18px] w-[18px]" /> : <ChevronRight className="h-[18px] w-[18px]" />}
                    </button>
                  )}
                </div>
                {isNewReport && newReportExpanded && (
                  <ul className="mt-1.5 space-y-0.5 pl-6">
                    {REPORT_CATEGORIES.map((cat) => {
                      const catActiveNow = categoryActive(cat.key);
                      return (
                        <li key={cat.key}>
                          <button
                            onClick={() => openNewInspectionCategory(cat.key)}
                            className={cn(
                              "relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors duration-200",
                              catActiveNow
                                ? "bg-gradient-to-r from-cyan-300/[0.14] to-transparent font-semibold text-white ring-1 ring-cyan-200/20"
                                : "font-medium text-sidebar-foreground/70 hover:bg-white/[0.05] hover:text-white",
                            )}
                          >
                            {catActiveNow && (
                              <span aria-hidden className="absolute left-0 top-1/2 h-4 w-1 -translate-y-1/2 rounded-r-full bg-sidebar-primary shadow-[0_0_8px_rgba(103,232,249,0.5)]" />
                            )}
                            {/* alignment indicator — a slim refined tick keeps
                                every report name aligned with its row
                                regardless of label length; it elongates and
                                turns cyan when the category is selected */}
                            <span
                              aria-hidden
                              className={cn(
                                "shrink-0 rounded-full transition-all duration-200",
                                catActiveNow ? "h-[3px] w-3.5 bg-sidebar-primary" : "h-[2px] w-2.5 bg-sidebar-foreground/35",
                              )}
                            />
                            <span className="truncate">{cat.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      {/* User footer */}
      <div className="relative z-10 border-t border-white/10 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400/30 to-blue-700/30 text-sm font-bold uppercase text-white ring-1 ring-white/25">
            {user.name.charAt(0)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold leading-tight text-white">
              {user.name}
            </div>
            <div className="mt-1 flex items-center">
              <Badge
                variant="outline"
                className="h-5 bg-sidebar-primary/10 px-1.5 text-[10px] uppercase border-sidebar-primary/40 text-sidebar-primary"
              >
                {user.dashboardRole === "ADMIN" ? "Administrator" : "Employee"}
              </Badge>
            </div>
          </div>
        </div>
        {user.passwordSet === false && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-3 w-full justify-start text-sidebar-foreground/80 hover:bg-white/[0.06] hover:text-white"
            onClick={() => {
              setPwError(null);
              setPw("");
              setPw2("");
              setPwOpen(true);
            }}
          >
            <KeyRound className="mr-2 h-4 w-4" />
            Set Password
          </Button>
        )}
        <Dialog open={pwOpen} onOpenChange={setPwOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Set a password</DialogTitle>
              <DialogDescription>
                Your account was registered through Google and doesn&apos;t have
                a password yet. Create one to also sign in with your email
                address and password. It must be at least 8 characters.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={submitPassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="setpw-new">New password</Label>
                <Input
                  id="setpw-new"
                  type="password"
                  autoComplete="new-password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  minLength={8}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="setpw-confirm">Confirm password</Label>
                <Input
                  id="setpw-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={pw2}
                  onChange={(e) => setPw2(e.target.value)}
                  minLength={8}
                  required
                />
              </div>
              {pwError && (
                <p className="text-sm text-red-600" role="alert">
                  {pwError}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPwOpen(false)}
                  disabled={pwBusy}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pwBusy}>
                  {pwBusy ? "Saving…" : "Set password"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <Button
          variant="ghost"
          size="sm"
          className="mt-3 w-full justify-start text-sidebar-foreground/80 hover:bg-white/[0.06] hover:text-white"
          onClick={async () => {
            // Clear the localStorage token (client-side) + DELETE cookie (server-side)
            try {
              if (typeof window !== "undefined") {
                window.localStorage.removeItem("ira_session_token");
              }
            } catch { /* ignore */ }
            try {
              await fetch("/api/auth", { method: "DELETE", credentials: "include" });
            } catch { /* ignore */ }
            setUser(null);
            setView("dashboard");
          }}
        >
          <LogOut className="mr-2 h-4 w-4" />
          Sign out
        </Button>
        <div className="mt-3 flex items-center gap-1.5 px-1 text-[10px] text-sidebar-foreground/55">
          <ShieldCheck className="h-3 w-3" />
          <span>DEMO BUILD · Use for evaluation only</span>
        </div>
      </div>
    </aside>
  );
}

// (no legacy LayoutDashboard export — removed with the Equipment Master era)
