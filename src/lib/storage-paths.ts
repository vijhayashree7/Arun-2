// Resolve stored file references from report/photo/drawing rows to real
// files on disk, so PDF and Word renders can embed them.
//
// Stored values come in several shapes accumulated over the project's life:
//   "/storage/photos/ATL_001_....png"   — URL-style path (the web root)
//   "/api/storage/photos/ATL_....png"   — API-served path
//   "storage/photos/ATL_....png"        — workspace-relative path
//   "photos/ATL_....png"                — storage-relative path
//   "/home/z/my-project/ArunTech/storage/photos/ATL_…png"
//                                       — legacy ABSOLUTE path captured on a
//                                         previous machine / workspace layout
//                                         (e.g. ATL_COMB_2026_* legacy rows)
//
// Resolution strategy (in order):
//   1. Normalise the reference to a storage-relative path.
//   2. Try the candidate under the current WORKSPACE_ROOT.
//   3. For legacy absolute paths that no longer exist, fall back to a
//      basename search inside the target storage directory — files that were
//      re-uploaded or re-rooted during workspace moves are still found.
//
// Returns the absolute path ONLY when the file exists on disk; otherwise
// null (callers render a "[File missing on disk]" placeholder instead of
// crashing the export).
import { existsSync } from "fs";
import { join, resolve, sep } from "path";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const STORAGE_ROOT = join(WORKSPACE_ROOT, "storage");

/** Normalise any stored reference to a "<subdir>/<file>" storage-relative path. */
function toStorageRelative(raw: string): string | null {
  let s = (raw ?? "").trim().replaceAll("\\", "/");
  if (!s) return null;
  s = s.split("?")[0];
  s = s.replace(/^\/?api\/storage\//, "").replace(/^\/?storage\//, "");
  // Legacy absolute path on the ORIGINAL machine (e.g. /home/<user>/<ws>/ArunTech/storage/...)
  if (s.startsWith("/") || /^[a-zA-Z]:\//.test(s)) {
    const marker = s.toLowerCase().lastIndexOf("storage/");
    if (marker !== -1) s = s.slice(marker + "storage/".length);
    else s = s.replace(/^\/+/, "");
  }
  s = s.replace(/^\/+/, "");
  // Safety: refuse traversal outside the storage root.
  if (s.includes("..")) return null;
  return s || null;
}

/** Basename fallback: find `name` directly inside `dir` (non-recursive). */
function findByName(dir: string, name: string): string | null {
  try {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  } catch { /* ignore */ }
  return null;
}

/**
 * Resolve a stored file reference to an absolute path that exists on disk.
 * Returns null when the reference is malformed or the file is missing.
 */
export function resolveStoredFile(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const rel = toStorageRelative(raw);
  if (!rel) return null;

  const underRoot = resolve(join(STORAGE_ROOT, rel));
  if (existsSync(underRoot)) return underRoot;

  // Legacy absolute reference that exists verbatim on THIS machine.
  if (/^([a-zA-Z]:)?[\\/]/.test(raw)) {
    const asIs = resolve(raw);
    if (existsSync(asIs)) return asIs;
  }

  // Re-rooted workspace: search the storage subdirectory (and the storage
  // root itself) by basename — handles photos re-uploaded under a new root
  // or directories flattened during migration.
  const name = rel.includes("/") ? rel.slice(rel.lastIndexOf("/") + 1) : rel;
  const subDir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  if (subDir && !subDir.includes("/")) {
    const hit = findByName(join(STORAGE_ROOT, subDir), name);
    if (hit) return hit;
  }
  const hitInStorageRoot = findByName(STORAGE_ROOT, name);
  return hitInStorageRoot;

  // (kept simple: no deep recursion — every asset family lives exactly one
  // level below storage/, separated by `sep` on all platforms)
}
