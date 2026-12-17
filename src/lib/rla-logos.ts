// ─── Fixed RLA report logos (client request) ───
//
// Every RLA report prints the SAME two predefined logos in the cover header:
//   LEFT  → TQ Cert – A TATA Enterprise (inspection agency / company logo)
//   RIGHT → TÜV INDIA                    (client-side logo)
//
// This module is the SINGLE source of truth for those two assets. The paths
// are unconditional: no employee upload or selection, no client record
// (logoPath), no client-name mapping and no other dynamic source can
// override them — regardless of the selected client, plant, employee
// account, report creation/editing or previously saved report data.
//
// The two files are DEDICATED copies under storage/logos, separate from the
// shared service-company logo (ArunTech, used by the other report modules)
// and from the client-logo mapping files, so nothing can overwrite them by
// accident and they cannot replace each other.
//
// PDF + Word generators read the same two paths, so the on-screen review
// preview (which renders the PDF endpoint) and the downloaded files always
// match.
import { existsSync } from "fs";
import { join } from "path";
import { WORKSPACE_ROOT } from "@/lib/workspace-root";

const RLA_LOGO_DIR = join(WORKSPACE_ROOT, "storage", "logos");

/** TQ Cert – A TATA Enterprise — fixed LEFT logo of every RLA report. */
export const RLA_COMPANY_LOGO_FILE = "rla-company-tq-cert.png";

/** TÜV INDIA — fixed RIGHT logo of every RLA report. */
export const RLA_CLIENT_LOGO_FILE = "rla-client-tuv-india.png";

/** Absolute path of the fixed company/agency logo, or null if missing. */
export function rlaCompanyLogoPath(): string | null {
  const p = join(RLA_LOGO_DIR, RLA_COMPANY_LOGO_FILE);
  return existsSync(p) ? p : null;
}

/** Absolute path of the fixed client-side logo, or null if missing. */
export function rlaClientLogoPath(): string | null {
  const p = join(RLA_LOGO_DIR, RLA_CLIENT_LOGO_FILE);
  return existsSync(p) ? p : null;
}
