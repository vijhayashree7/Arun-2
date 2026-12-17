// ─── Portable storage-path resolution (server-only) ──────────────────────
// Called once per server start from src/instrumentation.ts (nodejs runtime
// only — never bundled for the edge). Uploaded-asset paths stored by other
// machines are re-resolved against the project root when the exact stored
// path does not exist locally (README §6).

const MARKERS = ["/storage/", "/db/approved-pdfs/", "/db/backups/", "/upload/"] as const;

export function installPortableFs(): void {
  const { createRequire } = require("node:module") as typeof import("node:module");
  // createRequire returns the REAL CJS exports object of the builtin fs
  // module — mutating it is visible to every `import … from "fs"` in the
  // server bundles (node builtins are process-wide singletons).
  const req = createRequire(process.cwd() + "/package.json");
  const fs = req("fs") as typeof import("fs");
  const path = req("path") as typeof import("path");

  const cache = new Map<string, string>();
  // Capture the ORIGINAL functions before any wrapping — resolveStored must
  // never call the patched module methods (that would recurse infinitely).
  const origExists = fs.existsSync.bind(fs) as (p: string) => boolean;
  const resolveStored = (p: unknown): unknown => {
    if (typeof p !== "string" || !p || !path.isAbsolute(p)) return p;
    const cached = cache.get(p);
    if (cached) return cached;
    let out = p;
    if (!origExists(p)) {
      for (const marker of MARKERS) {
        const i = p.lastIndexOf(marker);
        if (i >= 0) {
          const candidate = path.join(process.cwd(), p.slice(i + 1));
          if (origExists(candidate)) {
            out = candidate;
            break;
          }
        }
      }
    }
    cache.set(p, out);
    return out;
  };

  const wrap = (name: "existsSync" | "readFileSync" | "statSync" | "unlinkSync"): void => {
    const orig = (fs as unknown as Record<string, unknown>)[name] as (...a: unknown[]) => unknown;
    if (typeof orig !== "function" || (orig as unknown as { __portable?: boolean }).__portable) return;
    const wrapped = (...args: unknown[]) => {
      args[0] = resolveStored(args[0]);
      return orig.apply(fs, args);
    };
    (wrapped as unknown as { __portable?: boolean }).__portable = true;
    (fs as unknown as Record<string, unknown>)[name] = wrapped;
  };

  wrap("existsSync");
  wrap("readFileSync");
  wrap("statSync");
  wrap("unlinkSync");
}
