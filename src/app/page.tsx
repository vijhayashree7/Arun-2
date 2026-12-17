"use client";

import { useEffect, useRef, useState } from "react";
import { useAppStore } from "@/lib/store";
import {
  apiFetch,
  registerUnauthorizedHandler,
  setSessionToken,
  clearSessionToken,
} from "@/lib/api-client";
import { LoginScreen } from "@/components/login-screen";
import { AppSidebar } from "@/components/layout/sidebar";
import { AdminDashboardView } from "@/components/views/admin-dashboard-view";
import { EmployeeDashboardView } from "@/components/views/employee-dashboard-view";
import { ClientsView } from "@/components/views/clients-view";
import { AuditLogView } from "@/components/views/audit-log-view";
import { PipelineReportsListView } from "@/components/views/pipeline-reports-list-view";
import { PipelineReportTypeSelectorView } from "@/components/views/pipeline-report-type-selector-view";
import { PipelineReportFormView } from "@/components/views/pipeline-report-form-view";
import { PipelineReportDetailView } from "@/components/views/pipeline-report-detail-view";
import { MetroReportFormView } from "@/components/views/metro-report-form-view";
import { MetroReportDetailView } from "@/components/views/metro-report-detail-view";
import { VbtReportFormView } from "@/components/views/vbt-report-form-view";
import { VbtReportDetailView } from "@/components/views/vbt-report-detail-view";
import { EctReportFormView } from "@/components/views/ect-report-form-view";
import { RlaReportFormView } from "@/components/views/rla-report-form-view";
import { RlaReportDetailView } from "@/components/views/rla-report-detail-view";
import { EctReportDetailView } from "@/components/views/ect-report-detail-view";
import { RfetReportFormView } from "@/components/views/rfet-report-form-view";
import { RfetReportDetailView } from "@/components/views/rfet-report-detail-view";
import { HardnessReportFormView } from "@/components/views/hardness-report-form-view";
import { HardnessReportDetailView } from "@/components/views/hardness-report-detail-view";
import { UtGovReportFormView } from "@/components/views/ut-gov-report-form-view";
import { UtGovReportDetailView } from "@/components/views/ut-gov-report-detail-view";
import { BorescopeReportFormView } from "@/components/views/borescope-report-form-view";
import { BorescopeReportDetailView } from "@/components/views/borescope-report-detail-view";
import { HoseScopeReportFormView } from "@/components/views/hosescope-report-form-view";
import { HoseScopeReportDetailView } from "@/components/views/hosescope-report-detail-view";
import { TankRlaReportFormView } from "@/components/views/tank-rla-report-form-view";
import { TankRlaReportDetailView } from "@/components/views/tank-rla-report-detail-view";
import { EmployeesView } from "@/components/views/employees-view";

interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "EMPLOYEE" | "INSPECTOR" | "APPROVER";
  dashboardRole: "ADMIN" | "EMPLOYEE";
}

export default function Home() {
  const { user, setUser, setView, view } = useAppStore();
  const [bootChecked, setBootChecked] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const loggingOutRef = useRef(false);

  useEffect(() => {
    const unregister = registerUnauthorizedHandler(() => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      setUser(null);
      setView("dashboard");
      setSessionExpired(true);
      clearSessionToken();
      void fetch("/api/auth", { method: "DELETE", credentials: "include" })
        .catch(() => {})
        .finally(() => { loggingOutRef.current = false; });
    });
    return unregister;
  }, [setUser, setView]);

  // Re-hydrate session on first render. The apiFetch helper automatically
  // includes the Authorization: Bearer <userId> header from localStorage.
  useEffect(() => {
    apiFetch<{ user: SessionUser | null }>("/api/auth")
      .then((r) => {
        if (r.user) {
          setUser(r.user);
          setSessionToken(r.user.id);
        }
      })
      .catch(() => {})
      .finally(() => setBootChecked(true));
  }, [setUser]);

  if (!bootChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-100">
        <div className="text-zinc-500">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen sessionExpired={sessionExpired} onDismissExpired={() => setSessionExpired(false)} />;
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <AppSidebar />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1500px] p-4 sm:p-6 lg:p-8">
          {/* Role-based dashboards */}
          {view === "admin-dashboard" && user.dashboardRole === "ADMIN" && <AdminDashboardView />}
          {view === "employee-dashboard" && <EmployeeDashboardView />}
          {/* Backward-compat: legacy "dashboard" view routes to role-appropriate dashboard */}
          {view === "dashboard" && (
            user.dashboardRole === "ADMIN" ? <AdminDashboardView /> : <EmployeeDashboardView />
          )}
          {/* Admin views.
              NOTE: Equipment Master (equipment / equipment-detail /
              equipment-form), CSV Import / Export, and the legacy
              equipment-inspections views were intentionally removed and
              must NOT be re-added. */}
          {view === "clients" && <ClientsView />}
          {view === "audit-logs" && <AuditLogView />}
          {/* Pipeline thickness reports */}
          {view === "pipeline-reports" && <PipelineReportsListView />}
          {view === "pipeline-report-type-selector" && <PipelineReportTypeSelectorView />}
          {view === "pipeline-report-form" && <PipelineReportFormView />}
          {view === "pipeline-report-detail" && <PipelineReportDetailView />}
          {/* Metro reports (fourth main category, independent storage) */}
          {view === "metro-report-form" && <MetroReportFormView />}
          {view === "metro-report-detail" && <MetroReportDetailView />}
          {/* VBT reports (sixth main category: Vacuum Box Testing,
              independent storage — see src/app/api/vbt + src/lib/vbt-form) */}
          {view === "vbt-report-form" && <VbtReportFormView />}
          {view === "vbt-report-detail" && <VbtReportDetailView />}
          {/* ECT reports (seventh main category: Eddy Current Testing,
              independent storage — see src/app/api/ect + src/lib/ect-form) */}
          {view === "ect-report-form" && <EctReportFormView />}
          {view === "ect-report-detail" && <EctReportDetailView />}
          {/* RLA reports (Remaining Life Assessment, independent storage —
              see src/app/api/rla + src/lib/rla-form) */}
          {view === "rla-report-form" && <RlaReportFormView />}
          {view === "rla-report-detail" && <RlaReportDetailView />}
          {/* RFET reports (eighth module entry: Remote Field Electromagnetic
              Testing — front page + navigation only; technical sections
              pending the client's RFET reference document) */}
          {view === "rfet-report-form" && <RfetReportFormView />}
          {view === "rfet-report-detail" && <RfetReportDetailView />}
          {/* Hardness Testing reports (ninth main category, independent
              storage — see src/app/api/hardness + src/lib/hardness-form) */}
          {view === "hardness-report-form" && <HardnessReportFormView />}
          {view === "hardness-report-detail" && <HardnessReportDetailView />}
          {/* UT (GOV) reports (tenth main category, independent storage —
              see src/app/api/ut-gov + src/lib/ut-gov-form): TWO independent
              report types, Vessel UT and Piping UT. */}
          {view === "ut-gov-report-form" && <UtGovReportFormView />}
          {view === "ut-gov-report-detail" && <UtGovReportDetailView />}
          {/* Borescope Inspection reports (eleventh main category,
              independent storage — see src/app/api/borescope +
              src/lib/borescope-form): cover, automatic index, fixed-label
              tables and per-tube image sections. */}
          {view === "borescope-report-form" && <BorescopeReportFormView />}
          {view === "borescope-report-detail" && <BorescopeReportDetailView />}
          {/* Hose Scope Inspection reports (twelfth main category,
              independent storage — see src/app/api/hosescope +
              src/lib/hosescope-form): standard cover page, Add-Row details
              table with numeric-only fields and fixed units, one tube-layout
              image and the six-image photograph grid. */}
          {view === "hosescope-report-form" && <HoseScopeReportFormView />}
          {view === "hosescope-report-detail" && <HoseScopeReportDetailView />}
          {/* Tank RLA reports (thirteenth main category, independent storage
              — see src/app/api/tank-rla + src/lib/tank-rla-form): a
              COMPLETELY SEPARATE report type with the Pressure Vessel RLA
              first-page design, the automatic multi-pass index and the
              Tank-specific calculation engine. */}
          {view === "tank-rla-report-form" && <TankRlaReportFormView />}
          {view === "tank-rla-report-detail" && <TankRlaReportDetailView />}
          {/* NOTE: the Pipe Standards admin view was removed. The
              /api/pipe-standards endpoints and reference data remain for
              the report workflow (nominal wall thickness lookup). */}
          {/* Employee management (admin only — sidebar hides it for employees) */}
          {view === "employees" && <EmployeesView />}
        </div>
      </main>
    </div>
  );
}
