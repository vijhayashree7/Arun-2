// ─── Metro photo storage helpers ───
// Shared by the upload route (thumbnail generation) and the caption /
// delete route (thumbnail cleanup). The thumbnail lives next to the
// original under a fixed naming convention — no schema change needed.
import { existsSync } from "fs";
import { unlink } from "fs/promises";

/** Thumbnail path convention: <original>.thumb.jpg next to the original. */
export function thumbPathFor(filePath: string): string {
  return `${filePath}.thumb.jpg`;
}

/** Delete a photo's original and its thumbnail (missing files ignored). */
export async function removePhotoFiles(filePath: string): Promise<void> {
  for (const p of [filePath, thumbPathFor(filePath)]) {
    if (existsSync(p)) {
      try { await unlink(p); } catch { /* already gone */ }
    }
  }
}
