"use client";

// PDF-page Review preview — performance-optimized.
//
// The Review renders the ACTUAL downloaded PDF (the same bytes the reviewer
// gets from "Download PDF") page by page with pdf.js inside A4 page frames,
// so the review matches the downloaded document exactly: same page breaks,
// headers, footers, margins, table widths, font sizes, colours and the
// Applicable Standards section. The optimization changes HOW pages are
// produced, never WHAT they contain — dimensions, breaks, fonts, spacing,
// colours and layout are untouched.
//
// Performance design:
// • Skeleton frames paint immediately on open (no blank wait, no layout
//   shift when canvases arrive — every frame keeps its A4 aspect ratio).
// • The pdf.js document is loaded once and CACHED at module level, keyed by
//   report id + the same content signature the download path uses, so
//   re-opening a review re-uses the fetched bytes (and even the parsed
//   document) instead of re-downloading and re-generating.
// • `getReportPdfBlob` is the single shared fetch used by BOTH the review
//   and the Download PDF button — one generation, never a duplicate call.
// • Pages 1–2 render immediately; every other page renders lazily via an
//   IntersectionObserver as it approaches the viewport (single render queue
//   → smooth scrolling, no long main-thread blocking). The observer root
//   and the scroll listener attach to the app's REAL scroll container
//   (<main class="flex-1 overflow-y-auto"> — the window itself never
//   scrolls), so the 1200px approach margin and the sweep safety net work
//   in the actual layout.
// • Pages far away from the viewport release their rasterized canvas
//   (placeholder keeps the layout identical) and re-render on approach,
//   keeping memory bounded for very large reports.
// • Clicking a page opens a lightbox re-rendering that single page at high
//   resolution (zoom) — served from the cached blob, no extra fetch.

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Maximize2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

type MinimalReport = {
  id: string;
  reportNumber: string;
  updatedAt?: string;
  /** The report type's own PDF endpoint (e.g. /api/ect/<id>/pdf). Detail
      views supply it; the pipeline endpoint remains the fallback so older
      callers keep working unchanged. */
  pdfUrl?: string;
  reportPhotos?: Array<{ id: string; sortOrder: number; caption?: string | null }>;
  certificates?: Array<{ id: string; sortOrder: number; caption?: string | null }>;
  linkedDrawings?: Array<{ id: string; drawingRevisionId?: string | null }>;
};

type PdfJs = typeof import("pdfjs-dist");
// The resolved pdf.js document (NOT the loading task's promise).
type PdfDocument = import("pdfjs-dist").PDFDocumentProxy;

const BASE_PAGE_WIDTH = 820; // CSS px for a full A4 page in the review
const IMMEDIATE_PAGES = 2;   // rendered without waiting for the observer
const APPROACH_MARGIN = 1200; // px around the viewport where pages pre-render
const RELEASE_DISTANCE = 6;  // release canvases more than N pages away
const MAX_RENDER_ATTEMPTS = 3; // per page per session — prevents retry churn

// ─── Content signature (identical to the download path) ─────────────────
// Any change that can alter the PDF changes the signature → the cached
// blob/document is invalidated automatically. Nothing else can make the
// review show stale content.
export function reportPdfSignature(report: MinimalReport): string {
  return [
    String(report.updatedAt ?? ""),
    (report.reportPhotos ?? []).map((p) => `${p.id}:${p.sortOrder}:${p.caption ?? ""}`).join("|"),
    (report.certificates ?? []).map((c) => `${c.id}:${c.sortOrder}:${c.caption ?? ""}`).join("|"),
    (report.linkedDrawings ?? []).map((d) => `${d.id}:${d.drawingRevisionId ?? ""}`).join("|"),
  ].join("#");
}

// ─── Shared per-report PDF cache (blob + parsed document) ────────────────
type CacheEntry = {
  sig: string;
  blob: Blob;
  docPromise: Promise<PdfDocument> | null;
};
const pdfCache = new Map<string, CacheEntry>(); // key: report.id
const inflightFetches = new Map<string, Promise<Blob>>(); // key: report.id

async function fetchReportPdfBlob(report: MinimalReport): Promise<Blob> {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
  // Each report type serves its PDF from its own module route (the detail
  // views pass e.g. /api/ect/<id>/pdf). Fetching the report's OWN endpoint
  // is what makes the preview show the same pages as the download; the
  // pipeline endpoint stays as the fallback for callers without a pdfUrl.
  const url = (report as { pdfUrl?: string }).pdfUrl ?? `/api/pipeline-inspections/${report.id}/pdf`;
  const res = await fetch(url, {
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Failed to generate the report PDF (${res.status}).`);
  }
  return res.blob();
}

/** The single shared PDF accessor for the review AND the download button:
 *  fetches once, caches by content signature, invalidates on any change.
 *  Concurrent callers (e.g. React StrictMode's double-mounted preview +
 *  the download button) share ONE in-flight fetch instead of racing the
 *  cache with duplicate network calls. */
export async function getReportPdfBlob(report: MinimalReport): Promise<Blob> {
  const sig = reportPdfSignature(report);
  const cached = pdfCache.get(report.id);
  if (cached && cached.sig === sig) return cached.blob;
  const inflight = inflightFetches.get(report.id);
  if (inflight) return inflight;
  const p = (async () => {
    const blob = await fetchReportPdfBlob(report);
    // Drop the parsed document of the stale entry before overwriting it.
    if (cached?.docPromise) {
      void cached.docPromise.then((d) => d.destroy()).catch(() => {});
    }
    pdfCache.set(report.id, { sig, blob, docPromise: null });
    return blob;
  })();
  inflightFetches.set(report.id, p);
  try {
    return await p;
  } finally {
    inflightFetches.delete(report.id);
  }
}

let loadPdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfjs(): Promise<PdfJs> {
  // Module-level singleton — the library and worker load exactly once.
  if (!loadPdfjsPromise) {
    loadPdfjsPromise = import("pdfjs-dist").then((lib) => {
      // The worker is served statically from /public (copied from
      // node_modules/pdfjs-dist/build/pdf.worker.min.mjs).
      lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return lib;
    });
  }
  return loadPdfjsPromise;
}

async function getPdfDocument(report: MinimalReport): Promise<PdfDocument> {
  const sig = reportPdfSignature(report);
  let entry = pdfCache.get(report.id);
  if (!entry || entry.sig !== sig) {
    await getReportPdfBlob(report);
    entry = pdfCache.get(report.id)!;
  }
  let docPromise = entry.docPromise;
  if (!docPromise) {
    docPromise = loadPdfjs().then(async (pdfjs) => {
      const data = new Uint8Array(await entry!.blob.arrayBuffer());
      return pdfjs.getDocument({ data }).promise;
    });
    entry.docPromise = docPromise;
  }
  return docPromise;
}

// ─── Component ────────────────────────────────────────────────────────────
type FrameState = "pending" | "rendering" | "done" | "released";

export function PdfPagePreview({ report }: { report: MinimalReport }) {
  const [phase, setPhase] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; pageCount: number }
  >({ kind: "loading" });
  const [zoomPage, setZoomPage] = useState<number | null>(null);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [zoomBusy, setZoomBusy] = useState(false);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const frameStates = useRef<Map<number, FrameState>>(new Map());
  const attemptsRef = useRef<Map<number, number>>(new Map()); // failed render attempts per page
  const queueRef = useRef<number[]>([]);       // pages waiting to render
  const renderingRef = useRef(false);          // one render at a time
  const runIdRef = useRef(0);                  // invalidates stale runs
  const cleanupRef = useRef<(() => void) | null>(null);
  const docRef = useRef<PdfDocument | null>(null);
  const sig = reportPdfSignature(report);

  /** Create the A4 skeleton frame for a page (keeps layout stable). */
  const ensureFrame = useCallback((n: number) => {
    const host = hostRef.current;
    if (!host || host.querySelector(`[data-frame="${n}"]`)) return;
    const frame = document.createElement("div");
    frame.dataset.frame = String(n);
    frame.className =
      "relative mx-auto w-full max-w-[820px] overflow-hidden border border-zinc-300 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.08)]";
    frame.style.aspectRatio = "210 / 297";
    frame.innerHTML =
      '<div class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-50">' +
      '<div class="h-5 w-5 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-500"></div>' +
      '<div class="text-[10px] text-zinc-400">Page ' + n + "</div></div>";
    host.appendChild(frame);
  }, []);

  /** Swap a frame's skeleton for its rendered canvas (same box, no shift). */
  const mountCanvas = useCallback((n: number, canvas: HTMLCanvasElement) => {
    const frame = hostRef.current?.querySelector(`[data-frame="${n}"]`);
    if (!frame) return;
    canvas.dataset.page = String(n);
    canvas.className = "absolute inset-0 block h-full w-full cursor-zoom-in bg-white";
    canvas.title = `Page ${n} — click to enlarge`;
    frame.replaceChildren(canvas);
  }, []);

  const renderPage = useCallback(async (n: number, doc: PdfDocument, token: number) => {
    const states = frameStates.current;
    if (states.get(n) === "done" || states.get(n) === "rendering") return;
    states.set(n, "rendering");
    try {
      const page = await doc.getPage(n);
      if (token !== runIdRef.current) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
      const viewport = page.getViewport({ scale: (BASE_PAGE_WIDTH / base.width) * dpr });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
      if (token !== runIdRef.current) return;
      mountCanvas(n, canvas);
      states.set(n, "done");
      attemptsRef.current.delete(n);
    } catch (e) {
      if ((e as { name?: string })?.name === "RenderingCancelledException") return;
      // Transient failure (e.g. raced a release): mark pending again so the
      // sweep/queue can retry — capped at MAX_RENDER_ATTEMPTS per page.
      attemptsRef.current.set(n, (attemptsRef.current.get(n) ?? 0) + 1);
      states.set(n, "pending");
    }
  }, [mountCanvas]);

  /** Single render queue — pages render one at a time so scrolling never
   *  freezes. Newly triggered pages go to the FRONT of the queue: the most
   *  recent intersection is the one closest to the current viewport, so it
   *  must win even when older pages are still queued (no priority inversion
   *  on fast scrolls/jumps). `priority` is kept for the initial pages so
   *  they render before any observer event can reorder the queue. */
  const enqueue = useCallback((n: number, priority: boolean) => {
    if ((attemptsRef.current.get(n) ?? 0) >= MAX_RENDER_ATTEMPTS) return;
    const q = queueRef.current;
    const idx = q.indexOf(n);
    if (idx >= 0) q.splice(idx, 1);
    if (priority) q.unshift(n);
    else {
      // Insert just after any still-queued priority pages (they are the
      // first pages of the report and always win), ahead of older
      // non-priority entries.
      let at = 0;
      while (at < q.length && q[at] <= IMMEDIATE_PAGES) at++;
      q.splice(at, 0, n);
    }
    void pumpQueue();
  }, []);

  const pumpQueue = useCallback(async () => {
    if (renderingRef.current) return;
    renderingRef.current = true;
    try {
      while (queueRef.current.length > 0 && docRef.current) {
        const n = queueRef.current.shift()!;
        await renderPage(n, docRef.current, runIdRef.current);
        // One immediate retry when the attempt failed transiently (state
        // back to "pending"); the sweep handles further retries, capped by
        // MAX_RENDER_ATTEMPTS.
        if (frameStates.current.get(n) === "pending" && (attemptsRef.current.get(n) ?? 0) < MAX_RENDER_ATTEMPTS) {
          await renderPage(n, docRef.current, runIdRef.current);
        }
      }
    } finally {
      renderingRef.current = false;
    }
  }, [renderPage]);

  /** Release canvases far from the viewport (bounded memory for large
   *  reports); the frame reverts to a skeleton and re-renders on approach. */
  const releaseFarPages = useCallback((currentTop: number, total: number) => {
    for (let n = 1; n <= total; n++) {
      if (Math.abs(n - currentTop) <= RELEASE_DISTANCE) continue;
      const frame = hostRef.current?.querySelector(`[data-frame="${n}"]`);
      if (frame && frameStates.current.get(n) === "done") {
        frame.replaceChildren();
        const ph = document.createElement("div");
        ph.className = "absolute inset-0 bg-zinc-50";
        frame.appendChild(ph);
        frameStates.current.set(n, "released");
      }
    }
  }, []);

  const load = useCallback(async () => {
    const token = ++runIdRef.current;
    queueRef.current = [];
    renderingRef.current = false;
    setPhase({ kind: "loading" });
    try {
      // Skeletons immediately; document from cache or network.
      const { doc, dispose } = await openDocument();
      if (token !== runIdRef.current) { dispose(); return; }
      docRef.current = doc;
      frameStates.current = new Map();
      attemptsRef.current = new Map();
      const host = hostRef.current;
      if (!host) return;
      host.replaceChildren();
      const total = doc.numPages;
      for (let n = 1; n <= total; n++) {
        frameStates.current.set(n, "pending");
        ensureFrame(n);
      }
      setPhase({ kind: "ready", pageCount: total });

      // Pages 1–2 first (fast first paint), the rest lazily on approach.
      enqueue(1, true);
      for (let n = 2; n <= Math.min(IMMEDIATE_PAGES, total); n++) enqueue(n, true);

      // The app does NOT scroll the window — the review lives inside an
      // inner scroll container (<main class="flex-1 overflow-y-auto">).
      // The observer root and the scroll listener must attach to that
      // container, otherwise (a) the 1200px approach margin can never
      // pre-render a page that is clipped by the container edge and (b)
      // the sweep safety net never fires on scroll. Falls back to the
      // viewport (root=null / window scroll) when there is no inner
      // scroll container.
      const findScrollRoot = (): HTMLElement | null => {
        let el: HTMLElement | null = host.parentElement;
        while (el && el !== document.body) {
          const oy = getComputedStyle(el).overflowY;
          if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) return el;
          el = el.parentElement;
        }
        return null;
      };
      const scrollRoot = findScrollRoot();
      const observer = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            const n = Number((e.target as HTMLElement).dataset.frame);
            const st = frameStates.current.get(n);
            if (n && (st === "pending" || st === "released")) enqueue(n, false);
          }
        },
        { root: scrollRoot, rootMargin: `${APPROACH_MARGIN}px 0px` },
      );
      host.querySelectorAll("[data-frame]").forEach((f) => observer.observe(f));

      // Self-healing sweep (interval + scroll): enqueues every pending or
      // released page inside the approach margin even if the observer
      // missed a transition (e.g. an instant scroll jump that raced a
      // render failure — an intersecting frame gets no further observer
      // events, so a sweep is the safety net), and releases canvases far
      // from the viewport to keep memory bounded.
      const sweep = () => {
        if (runIdRef.current !== token || !docRef.current) return;
        const vh = window.innerHeight;
        let topVisible = Number.POSITIVE_INFINITY;
        host.querySelectorAll<HTMLElement>("[data-frame]").forEach((f) => {
          const r = f.getBoundingClientRect();
          const n = Number(f.dataset.frame);
          if (r.bottom > 0 && r.top < vh) topVisible = Math.min(topVisible, n);
          if (r.bottom < vh - APPROACH_MARGIN || r.top > vh + APPROACH_MARGIN) return;
          const st = frameStates.current.get(n);
          if (st === "pending" || st === "released") enqueue(n, false);
        });
        if (Number.isFinite(topVisible)) releaseFarPages(topVisible, total);
      };
      const sweepTimer = window.setInterval(sweep, 700);
      // Scroll events: the real scroll container when one exists (the app's
      // <main>), plus the window as a fallback for short reports / other
      // layouts — one of the two always carries the actual scroll.
      const onScroll = () => sweep();
      if (scrollRoot) scrollRoot.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("scroll", onScroll, { passive: true });
      sweep();
      cleanupRef.current = () => {
        observer.disconnect();
        window.clearInterval(sweepTimer);
        if (scrollRoot) scrollRoot.removeEventListener("scroll", onScroll);
        window.removeEventListener("scroll", onScroll);
      };
    } catch (e) {
      if (token !== runIdRef.current) return;
      setPhase({ kind: "error", message: (e as { message?: string })?.message ?? "Failed to render the report preview." });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report.id, sig, ensureFrame, mountCanvas, enqueue, releaseFarPages]);

  // `openDocument` loads from the module cache when possible and registers
  // cleanup (destroy the parsed doc) for stale generations.
  const openDocument = useCallback(async (): Promise<{ doc: PdfDocument; dispose: () => void }> => {
    const cachedSig = pdfCache.get(report.id)?.sig;
    const doc = await getPdfDocument(report);
    const fresh = pdfCache.get(report.id)?.sig === cachedSig;
    return {
      doc,
      dispose: fresh
        ? () => {} // still the live entry — keep it cached
        : () => { void doc.destroy().catch(() => {}); },
    };
  }, [report.id]);

  useEffect(() => {
    void load();
    return () => { cleanupRef.current?.(); cleanupRef.current = null; };
  }, [load]);

  /** Retry after an error: drop the cached entry for this report and reload. */
  function retry() {
    const entry = pdfCache.get(report.id);
    if (entry?.docPromise) { void entry.docPromise.then((d) => d.destroy()).catch(() => {}); }
    pdfCache.delete(report.id);
    void load();
  }

  // Zoom: re-render the clicked page at high resolution. Uses the CACHED
  // parsed document (getPdfDocument — signature-checked, shared with the
  // page canvases) instead of re-parsing the whole blob on every zoom
  // click, so zoom opens are near-instant after the review has loaded and
  // no extra document/worker memory is allocated per click.
  async function openZoom(n: number) {
    setZoomPage(n);
    setZoomUrl(null);
    setZoomBusy(true);
    try {
      const doc = await getPdfDocument(report);
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = (1600 / base.width) * (typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
      setZoomUrl(canvas.toDataURL("image/png"));
    } catch {
      setZoomUrl(null);
    } finally {
      setZoomBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-md border border-zinc-300 bg-[#f1f4f9] px-3 py-2">
        <div className="text-xs font-bold text-zinc-800">
          Report Preview — A4 pages, identical to the downloaded PDF
        </div>
        <div className="text-xs text-zinc-600">
          {phase.kind === "ready" ? `${phase.pageCount} page${phase.pageCount === 1 ? "" : "s"}` : "…"}
        </div>
      </div>

      {phase.kind === "loading" && (
        <div className="flex items-center gap-3 rounded-md border border-zinc-300 bg-white px-4 py-3">
          <Loader2 className="h-4 w-4 animate-spin text-zinc-500" />
          <p className="text-xs text-zinc-500">Preparing report pages…</p>
        </div>
      )}

      {phase.kind === "error" && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-red-300 bg-red-50 py-16">
          <p className="max-w-md text-center text-xs text-red-800">{phase.message}</p>
          <Button variant="outline" size="sm" onClick={retry}>
            <RefreshCw className="mr-2 h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      )}

      {/* One A4 sheet per PDF page, stacked vertically — skeletons first,
          canvases fill in as pages render (prioritized + lazy). Scroll
          through the report exactly as it prints. */}
      <div
        ref={hostRef}
        className="space-y-6 rounded-md bg-zinc-100 p-4 sm:p-6"
        onClick={(e) => {
          const canvas = (e.target as HTMLElement).closest("canvas");
          const n = canvas?.dataset.page;
          if (n) void openZoom(Number(n));
        }}
      />

      {/* Zoom lightbox — single page at high resolution */}
      <Dialog open={zoomPage !== null} onOpenChange={(o) => { if (!o) { setZoomPage(null); setZoomUrl(null); } }}>
        <DialogContent className="max-w-[95vw] sm:max-w-[900px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Maximize2 className="h-4 w-4" /> Page {zoomPage} of the downloaded PDF
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-[75vh] overflow-auto rounded border border-zinc-300 bg-white">
            {zoomBusy || !zoomUrl ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={zoomUrl} alt={`Page ${zoomPage}`} className="w-full h-auto" />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
