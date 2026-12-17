#!/usr/bin/env bash
# Exports the complete ArunTech application as a single ZIP for local VS Code use.
# - stages an exact copy of the project (no node_modules/.next/.git/logs/agent dirs)
# - cleans agent sample data + scrubs credentials on the STAGED DB copy only
# - regenerates FILE_INVENTORY.txt from the staged tree
# - zips, then validates: integrity, entry counts vs staged tree, key files,
#   forbidden files, and a full extract-and-diff equivalence test
set -euo pipefail

ROOT=/home/z/my-project
STAGE="$ROOT/ArunTech_export_staging"
APP="$STAGE/ArunTech"
ZIP="$ROOT/download/ArunTech_Complete_Application_Latest.zip"

echo "── 1. staging exact copy"
rm -rf "$STAGE"; mkdir -p "$APP"
cd "$ROOT"
cp -a .env.example .gitignore Caddyfile README.md worklog.md \
      assets db docs examples mini-services prisma public scripts src storage tests \
      package.json package-lock.json bun.lock tsconfig.json next.config.ts \
      postcss.config.mjs tailwind.config.ts eslint.config.mjs components.json \
      next-env.d.ts "$APP/"
symlinks=$(find "$APP" -type l | wc -l)
echo "staged (symlinks: $symlinks)"

echo "── 2. remove agent sample data from staged DB"
DATABASE_URL="file:$APP/db/custom.db" bun "$ROOT/scripts/export-clean-staged-db.ts" 2>&1 | grep -vE "^prisma:(query|info)"

echo "── 3. scrub credentials on staged DB (preserves all project data)"
DATABASE_URL="file:$APP/db/custom.db" bun "$ROOT/scripts/scrub-db-for-export.ts" 2>&1 | grep -vE "^prisma:(query|info)"

echo "── 4. regenerate FILE_INVENTORY.txt from staged tree"
cd "$APP"
find . -type f | sed 's|^\./||' | LC_ALL=C sort > FILE_INVENTORY.txt
echo "inventory lines: $(wc -l < FILE_INVENTORY.txt)"

echo "── 5. zip"
cd "$STAGE"
rm -f "$ZIP"
zip -rq "$ZIP" ArunTech

echo "── 6. validate"
echo "── 6a. archive integrity"
unzip -tq "$ZIP" | tail -1

echo "── 6b. entry counts (zip vs staged tree)"
zip_files=$(zipinfo -1 "$ZIP" | grep -vc '/$')
zip_dirs=$(zipinfo -1 "$ZIP" | grep -c '/$')
st_files=$(find "$APP" -type f | wc -l)
st_dirs=$(find "$APP" -type d | wc -l)   # includes the ArunTech root, like the zip does
echo "zip: $zip_files files / $zip_dirs folders | staged: $st_files files / $st_dirs folders"
[ "$zip_files" = "$st_files" ] && [ "$zip_dirs" = "$st_dirs" ] && echo "COUNT MATCH ✓" || { echo "COUNT MISMATCH ✗"; exit 1; }

echo "── 6c. forbidden entries must be absent"
zipinfo -1 "$ZIP" > "$STAGE/ziplist.txt"   # single listing; grep the file (grep -q + pipefail causes SIGPIPE false negatives)
bad=$(grep -E '^ArunTech/(node_modules/|\.next/|\.git/|upload/|skills/|download/|dev\.log$|dev\.pid$|tsconfig\.tsbuildinfo$|\.env$)' "$STAGE/ziplist.txt" || true)
if [ -z "$bad" ]; then echo "no forbidden entries ✓"; else echo "FORBIDDEN FOUND ✗"; echo "$bad" | head; exit 1; fi

echo "── 6d. required entries present"
missing=0
for f in ArunTech/package.json ArunTech/bun.lock ArunTech/package-lock.json ArunTech/tsconfig.json \
         ArunTech/next.config.ts ArunTech/tailwind.config.ts ArunTech/postcss.config.mjs \
         ArunTech/eslint.config.mjs ArunTech/components.json ArunTech/.env.example \
         ArunTech/.gitignore ArunTech/README.md ArunTech/prisma/schema.prisma \
         ArunTech/prisma/migrations/0001_initial_schema.sql ArunTech/db/custom.db \
         ArunTech/src/lib/report-categories.ts ArunTech/assets/fonts/Carlito-Bold.ttf \
         ArunTech/FILE_INVENTORY.txt; do
  grep -Fxq "$f" "$STAGE/ziplist.txt" || { echo "MISSING: $f ✗"; missing=1; }
done
for d in photos drawings certificates logos pdfs tank-rla; do
  n=$(grep -c "^ArunTech/storage/$d/" "$STAGE/ziplist.txt") ; echo "storage/$d: $n files"
  [ "$n" -gt 0 ] || missing=1
done
n=$(grep -c "^ArunTech/prisma/migrations/" "$STAGE/ziplist.txt") ; echo "prisma/migrations: $n entries"
n=$(grep -c "^ArunTech/src/app/api/" "$STAGE/ziplist.txt") ; echo "src/app/api routes: $n entries"
[ "$missing" = 0 ] && echo "all required entries ✓" || exit 1

echo "── 6e. report category implementations (13 categories / 25 types)"
grep -c 'cat("' "$APP/src/lib/report-categories.ts" | xargs echo "categories defined:"
for v in pipeline vessel tank metro vbt ect rfet hardness ut-gov rla borescope hosescope tank-rla; do
  c=$(find "$APP/src/components" "$APP/src/app" -iname "*$v*" -type f | wc -l)
  printf "  %-10s %s source files\n" "$v" "$c"
done

echo "── 6f. extract-and-diff equivalence test"
rm -rf "$STAGE/_verify"; mkdir -p "$STAGE/_verify"
unzip -q "$ZIP" -d "$STAGE/_verify"
if diff -rq "$STAGE/_verify/ArunTech" "$APP" > "$STAGE/diff.txt" 2>&1; then
  echo "extracted tree identical to staged tree ✓"
else
  echo "DIFFERENCES ✗"; head -20 "$STAGE/diff.txt"; exit 1
fi

echo "── 7. result"
ls -lh "$ZIP" | awk '{print "ZIP size: " $5 "  " $9}'
sha256sum "$ZIP" | awk '{print "sha256: " $1}'
echo "staging kept at $STAGE for inspection; remove when done"
