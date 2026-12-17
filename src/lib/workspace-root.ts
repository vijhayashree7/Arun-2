// Absolute root of the ArunTech workspace on this machine.
//
// All server-side storage paths (uploaded photos, drawings, certificates,
// generated PDFs) are resolved relative to this root:
//   `${WORKSPACE_ROOT}/storage/photos`, `${WORKSPACE_ROOT}/storage/pdfs`, …
//
// Set WORKSPACE_ROOT in the environment to pin a location explicitly
// (e.g. when running the standalone production build from another cwd);
// otherwise the Next.js server cwd — the project root — is used, which is
// correct for `bun run dev` / `next dev` / `next start` started in the
// project folder.
export const WORKSPACE_ROOT = process.env.WORKSPACE_ROOT || process.cwd();
