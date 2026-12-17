"use client";

// ─── Autosave status pill (client request) ───
// Unobtrusive inline status for the application-wide autosave: dirty /
// saving / saved / error / offline. Rendered once per form view (fixed
// top-right so it never disturbs the form layout).
import { Loader2 } from "lucide-react";

import type { AutosaveStatus } from "@/hooks/use-autosave";

interface AutosaveStatusProps {
  status: AutosaveStatus;
  lastSavedAt: number | null;
  onRetry: () => void;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function AutosaveStatus({ status, lastSavedAt, onRetry }: AutosaveStatusProps) {
  if (status === "idle") return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 rounded-full border bg-background/80 px-2.5 py-1 text-xs shadow-sm backdrop-blur"
    >
      {status === "dirty" ? (
        <>
          <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
          <span className="text-muted-foreground">Unsaved changes</span>
        </>
      ) : null}
      {status === "saving" ? (
        <>
          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">Saving…</span>
        </>
      ) : null}
      {status === "saved" ? (
        <>
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
          <span className="text-muted-foreground">Saved{lastSavedAt ? ` ${formatTime(lastSavedAt)}` : ""}</span>
        </>
      ) : null}
      {status === "error" ? (
        <>
          <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />
          <button
            type="button"
            onClick={onRetry}
            className="font-medium text-red-600 underline-offset-2 hover:underline"
          >
            Save failed – Retry
          </button>
        </>
      ) : null}
      {status === "offline" ? (
        <>
          <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
          <span className="text-amber-600">Offline — changes kept locally</span>
        </>
      ) : null}
    </div>
  );
}
