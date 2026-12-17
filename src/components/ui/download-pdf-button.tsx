import { Download, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Shared "Download PDF" button — the ONE standardized download control for
 * every report type (Piping / Vessel / Tank / Metro) on both portals.
 *
 * Design tokens (do not override):
 * - variant="outline", size defaults to "default" (h-9, rounded-md, px-3
 *   with icon, text-sm font-medium) matching the report-header design
 *   reference; pass size="sm" only in compact contexts (history table rows).
 * - Icon: lucide `Download`, auto-sized size-4 via the button base
 *   (`[&_svg:not([class*='size-'])]:size-4`); spacing comes from the
 *   variant's built-in `gap` — never add mr-* margins here.
 * - Loading: Loader2 with animate-spin, label switches to "Generating…".
 * `className` is for external layout only (e.g. w-full sm:w-auto).
 */
export function DownloadPdfButton({
  onClick,
  busy = false,
  disabled = false,
  size = "default",
  title,
  className,
}: {
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  size?: "default" | "sm";
  title?: string;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      title={title}
      disabled={disabled || busy}
      onClick={onClick}
      className={cn(className)}
    >
      {busy ? (
        <Loader2 className="animate-spin" aria-hidden="true" />
      ) : (
        <Download aria-hidden="true" />
      )}
      {busy ? "Generating…" : "Download PDF"}
    </Button>
  );
}
