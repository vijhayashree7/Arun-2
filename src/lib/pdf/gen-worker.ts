// PDF generation worker — runs the report generator in an ISOLATED
// short-lived process, spawned per request by the PDF routes.
//
// Why a separate process: generation decodes every photograph/certificate
// (native libvips memory) and renders the document twice (two-pass TOC).
// Inside the long-lived Next.js server those native allocations fragment
// the heap and — on photo-heavy reports — can push the whole server over
// the container's memory limit (observed: kernel OOM-kill at ~2.7 GB RSS).
// A per-job child process releases every byte back to the OS when it
// exits, so the server itself never accumulates generation memory.
//
// Protocol: the parent writes ONE JSON object on stdin:
//   { report, measurements, photos, linkedDrawings, orientation }
// and reads the finished PDF bytes on stdout. Any failure is reported as
// a single JSON line on stderr: { "error": "..." } followed by exit code 1.

import { generatePipelineReportPdf } from "./pipeline-report";

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const orientation = input.orientation === "landscape" ? "landscape" : "portrait";
  await generatePipelineReportPdf(input, process.stdout, orientation);
  // Nothing after end() — stdout IS the deliverable.
}

main().catch((e: unknown) => {
  process.stderr.write(JSON.stringify({ error: (e as Error)?.message ?? String(e) }) + "\n");
  process.exit(1);
});
