#!/usr/bin/env bash
# Verify Metro header consistency (MPT/DPT/UT) + ECT Total No. of Tubes
set -u
BASE="http://localhost:3000"
AUTH="Authorization: Bearer cmvoyxxdn0000sx4ao65tzrsp"
COOKIE_JAR="/tmp/aruntech-test-cookies.txt"
ADMIN_ID="cmvoyxxdn0000sx4ao65tzrsp"

check_metro_header() {
  local id="$1" label="$2" expect_title="$3"
  local pdf="/tmp/metro-$label.pdf"
  local code=$(curl -s -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/metro-inspections/$id/pdf" --max-time 120 -o "$pdf" -w "%{http_code}")
  local size=$(wc -c < "$pdf")
  pdftotext -layout "$pdf" /tmp/metro-$label.txt 2>/dev/null
  local name=$(grep -c "ARUNTECH INDUSTRIAL SERVICES PRIVATE LIMITED" /tmp/metro-$label.txt)
  local addr=$(grep -c "No.249, Second Main Road, East Avenue, Korattur" /tmp/metro-$label.txt)
  local title=$(grep -c "$expect_title" /tmp/metro-$label.txt)
  printf "  %-6s PDF HTTP %s | %5s bytes | company:%s addr:%s title:%s\n" "$label" "$code" "$size" "$name" "$addr" "$title"
}

echo "=== Metro header consistency across all 4 types ==="
# MPT
check_metro_header "cmxppeyns002nmqz0fq4oe2ku" "MPT" "MAGNETIC PARTICLE INSPECTION REPORT"
# DPT
check_metro_header "cmwolk2an002nt3kydtnbmo01" "DPT" "DYE PENETRANT INSPECTION REPORT"
# UT
check_metro_header "cmxq0e7b7006bohpsm3rbzae1" "UT" "ULTRASONIC TEST REPORT"
# WPQT (already verified, re-confirm header)
check_metro_header "cmxpsqmki001pmqszf3lpl2nh" "WPQT" "WELDING PERFORMANCE QUALIFICATION TEST"

echo ""
echo "=== ECT: Total No. of Tubes auto-calc verification ==="
ECT_ID=$(cat /tmp/ect_id)
echo "ECT report id: $ECT_ID"
# Inspect the ECT report formState via the API
curl -s -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/ect/$ECT_ID" --max-time 60 | node -e "
let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{
  try{
    const r=JSON.parse(d);
    const fs = typeof r.formState==='string'?JSON.parse(r.formState):r.formState;
    const reg = fs.registerRows||[];
    const entered = reg.filter(x=>(x.rowColumnNo||'').trim()||(x.tubeNo||'').trim()||(x.observation||'').trim()||x.result).length;
    const completed = reg.filter(x=>x.result).length;
    const eqTotal = fs.equipment?.totalNoOfTubes;
    const obsTotal = fs.observationQuantities?.TOTAL;
    console.log('  register rows (entered):', entered, '| completed (with Result):', completed);
    console.log('  equipment.totalNoOfTubes:', JSON.stringify(eqTotal));
    console.log('  observationQuantities.TOTAL:', JSON.stringify(obsTotal));
    console.log('  client:', r.client?.name||'-');
  }catch(e){console.log('  parse ERR:', e.message)}
});"

echo ""
echo "  --- ECT PDF Total No. of Tubes (extracted text) ---"
ECT_PDF="/tmp/ect-test.pdf"
curl -s -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/ect/$ECT_ID/pdf" --max-time 120 -o "$ECT_PDF" -w "  ECT PDF HTTP %{http_code}\n"
pdftotext -layout "$ECT_PDF" /tmp/ect-test.txt 2>/dev/null
grep -iE "Total No\. of Tubes|No\. of Tubes Inspected" /tmp/ect-test.txt | head -6

echo ""
echo "=== RFET: create a test report (none exist) and verify form compiles ==="
# Create a minimal RFET report
CREATE_RESP=$(curl -s -b "$COOKIE_JAR" -H "$AUTH" -H "Content-Type: application/json" -X POST "$BASE/api/rfet" -d '{"reportNumber":"RFET-TEST-001","reportType":"RFET","clientId":null,"plantId":null,"inspectionDate":"2026-12-16"}' --max-time 60)
echo "  create response: $(echo "$CREATE_RESP" | head -c 200)"
RFET_ID=$(echo "$CREATE_RESP" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const j=JSON.parse(d);console.log(j.id||j.report?.id||'')}catch(e){console.log('')}})")
echo "  RFET report id: $RFET_ID"
if [ -n "$RFET_ID" ]; then
  echo "$RFET_ID" > /tmp/rfet_id
  # Verify the RFET report loads (form compiles)
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/rfet/$RFET_ID" --max-time 60)
  echo "  GET /api/rfet/$RFET_ID -> HTTP $CODE"
fi

echo ""
echo "=== dev.log: any new errors? ==="
grep -iE "error|⨯|failed|cannot|TypeError|SyntaxError|Module not found|Failed to compile" dev.log 2>/dev/null | grep -viE "prisma:query|prisma:engine|telemetry|deprecated|install-scripts" | tail -10
echo "(empty = no errors)"
