"use client";

// ─── Application-wide autosave (client request) ───
// Debounced silent saves with an immediate localStorage crash backup and a
// status state for the <AutosaveStatus /> pill. Saves are serialized: an
// in-flight request is never overlapped — the hook re-checks after it
// completes so the newest snapshot always wins and older snapshots never
// overwrite newer edits. Flush triggers (any blur, tab hidden, pagehide,
// back online) persist pending edits immediately.
import { useCallback, useEffect, useRef, useState } from "react";

export type AutosaveStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "offline";

export interface AutosaveBackup {
  snapshot: string;
  ts: number;
}

const RETRY_DELAY_MS = 8000;

// Crash-recovery backup reader — used by the module load paths to offer
// unsaved changes back after a browser crash / accidental close.
export function readAutosaveBackup(key: string): AutosaveBackup | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AutosaveBackup;
    if (!parsed || typeof parsed.snapshot !== "string" || typeof parsed.ts !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeAutosaveBackup(key: string | null, snapshot: string): void {
  if (!key) return;
  try {
    const backup: AutosaveBackup = { snapshot, ts: Date.now() };
    window.localStorage.setItem(key, JSON.stringify(backup));
  } catch {
    // Quota exceeded / private mode — the backup is best-effort only.
  }
}

function removeAutosaveBackup(key: string | null): void {
  if (!key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export interface UseAutosaveOptions {
  /** Report loaded AND the current status still allows editing. */
  enabled: boolean;
  /** JSON.stringify of ALL relevant state — any change marks the form dirty. */
  snapshot: string;
  /** Silent save; resolves false on failure (no toasts inside). */
  save: () => Promise<boolean>;
  /** e.g. "aruntech:autosave:vbt:12" — null disables the local backup. */
  storageKey: string | null;
  /** Debounce before the network save (default 1200ms). */
  debounceMs?: number;
}

export function useAutosave(opts: UseAutosaveOptions) {
  const { enabled, snapshot, save, storageKey, debounceMs = 1200 } = opts;

  const [status, setStatus] = useState<AutosaveStatus>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  const snapshotRef = useRef(snapshot);
  const baselineRef = useRef(""); // last persisted snapshot ("" = not baselined yet)
  const hasSavedRef = useRef(false);
  const saveRef = useRef(save);
  const enabledRef = useRef(enabled);
  const storageKeyRef = useRef(storageKey);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef(false);
  const doSaveRef = useRef<() => Promise<void>>(async () => {});

  // Latest props are always reachable from the (stable) callbacks below.
  saveRef.current = save;
  enabledRef.current = enabled;
  storageKeyRef.current = storageKey;

  const clearTimers = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
  }, []);

  // ONE pending auto-retry — a failed save is retried once after a short
  // pause (cleared/re-armed on every new attempt, guarded by enabled).
  const scheduleRetry = useCallback(() => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      if (enabledRef.current) void doSaveRef.current();
    }, RETRY_DELAY_MS);
  }, []);

  const doSave = useCallback(async () => {
    if (!enabledRef.current) return;
    const json = snapshotRef.current;
    if (json === baselineRef.current) return; // nothing new to persist
    if (pendingRef.current) return; // the in-flight save re-checks below
    pendingRef.current = true;
    setStatus("saving");
    try {
      const ok = await saveRef.current();
      pendingRef.current = false;
      if (!enabledRef.current) return;
      if (ok) {
        // Baseline is the snapshot captured at save start — edits typed
        // during the request stay dirty and are saved again immediately.
        baselineRef.current = json;
        hasSavedRef.current = true;
        setLastSavedAt(Date.now());
        if (snapshotRef.current !== baselineRef.current) {
          setStatus("dirty");
          void doSaveRef.current();
        } else {
          setStatus("saved");
          // Everything is on the server — drop the local crash backup so
          // recovery never resurrects older-than-server data.
          removeAutosaveBackup(storageKeyRef.current);
        }
      } else {
        setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error");
        scheduleRetry();
      }
    } catch {
      pendingRef.current = false;
      if (!enabledRef.current) return;
      setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error");
      scheduleRetry();
    }
  }, [scheduleRetry]);
  doSaveRef.current = doSave;

  /** Skip the debounce — persist now (flush triggers and manual retry). */
  const flushNow = useCallback(() => {
    clearTimers();
    void doSaveRef.current();
  }, [clearTimers]);

  const retry = useCallback(() => flushNow(), [flushNow]);

  // The load path pins the baseline to the ORIGINAL server-loaded snapshot
  // so recovered local changes differ from it and are persisted right away.
  const setBaseline = useCallback((snap: string) => {
    baselineRef.current = snap;
  }, []);

  // React to every snapshot change: back up locally right away, debounce
  // the network save.
  useEffect(() => {
    snapshotRef.current = snapshot;
    if (!enabled) return;
    if (snapshot === baselineRef.current) {
      setStatus(hasSavedRef.current ? "saved" : "idle");
      writeAutosaveBackup(storageKey, snapshot);
      return;
    }
    setStatus((s) => (s === "saving" ? s : "dirty"));
    writeAutosaveBackup(storageKey, snapshot);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void doSaveRef.current();
    }, debounceMs);
    return () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [snapshot, enabled, storageKey, debounceMs]);

  // Enable/disable transitions: re-baseline on first enable (nothing is
  // written until the user actually edits), tear everything down on disable.
  useEffect(() => {
    if (!enabled) {
      clearTimers();
      setStatus("idle");
      hasSavedRef.current = false;
      baselineRef.current = "";
      return;
    }
    if (baselineRef.current === "") baselineRef.current = snapshotRef.current;
  }, [enabled, clearTimers]);

  // Flush triggers: any blur, tab hidden, page leaving, connection back.
  useEffect(() => {
    const isDirty = () => snapshotRef.current !== baselineRef.current;
    const onFocusOut = () => { if (isDirty()) flushNow(); };
    const onVisibility = () => { if (document.visibilityState === "hidden" && isDirty()) flushNow(); };
    const onPageHide = () => { if (isDirty()) flushNow(); };
    const onOnline = () => { if (isDirty()) flushNow(); };
    window.addEventListener("focusout", onFocusOut);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", onOnline);
    };
  }, [flushNow]);

  // Final teardown.
  useEffect(() => clearTimers, [clearTimers]);

  return { status, lastSavedAt, retry, flushNow, setBaseline };
}
