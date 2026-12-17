// ─── Next.js instrumentation hook ────────────────────────────────────────
// Runs once per server start. On the nodejs runtime it installs the
// portable storage-path resolution (see src/lib/portable-fs.ts): uploaded
// assets stored with absolute paths from other machines are re-resolved
// against the project root, so a downloaded project renders every shipped
// photo, drawing, certificate and logo without manual path fixes.
//
// The shim lives in a server-only module that is imported dynamically —
// nothing node-specific is statically imported here, so the edge runtime
// bundle stays clean.

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installPortableFs } = await import("./lib/portable-fs");
  installPortableFs();
}
