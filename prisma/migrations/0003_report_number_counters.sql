-- Automatic report numbering: one counter row per abbreviation prefix.
-- Generation is an atomic UPDATE (see src/lib/domain/report-numbering.ts);
-- rows are never deleted, so sequences survive restarts and report deletion.

CREATE TABLE IF NOT EXISTS "ReportNumberCounter" (
    "prefix"    TEXT NOT NULL PRIMARY KEY,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL
);
