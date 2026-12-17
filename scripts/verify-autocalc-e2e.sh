#!/usr/bin/env bash
# End-to-end: create temp ECT + RFET reports with register rows, verify
# persisted Total No. of Tubes (auto = register count) + PDF reflects it, then delete.
set -u
BASE="http://localhost:3000"
AUTH="Authorization: Bearer cmvoyxxdn0000sx4ao65tzrsp"
COOKIE_JAR="/tmp/aruntech-test-cookies.txt"
CLIENT_ID="cmwokuy4p0016t3ky94v25zo5"
RN_ECT="ECT-AUTOCALC-VERIFY"
RN_RFET="RFET-AUTOCALC-VERIFY"

# Register rows: 4 entered, 3 with a Result (completed). Result uses en-dash.
REGISTER_ROWS='[{"id":"r1","rowColumnNo":"1","tubeNo":"101","result":"0\u201320%","observation":""},{"id":"r2","rowColumnNo":"2","tubeNo":"102","result":"Plugged","observation":""},{"id":"r3","rowColumnNo":"3","tubeNo":"103","result":"","observation":"pending"},{"id":"r4","rowColumnNo":"4","tubeNo":"104","result":"21\u201340%","observation":""}]'

create_report() {
  local route="$1" rn="$2"
  curl -s -b "$COOKIE_JAR" -H "$AUTH" -H "Content-Type: application/json" -X POST "$BASE/api/$route" \
    -d "{\"clientId\":\"$CLIENT_ID\",\"reportNumber\":\"$rn\",\"inspectionDate\":\"2026-12-16\"}" --max-time 60 \
    | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const j=JSON.parse(d);console.log(j.id||j.report?.id||'')}catch(e){console.log('')}})"
}

put_register_rows() {
  local route="$1" id="$2"
  # GET current formState, add registerRows, PUT back.
  local fs=$(curl -s -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/$route/$id" --max-time 60 \
    | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const r=JSON.parse(d);const fs=typeof r.formState==='string'?JSON.parse(r.formState):r.formState;fs.registerRows=$REGISTER_ROWS;process.stdout.write(JSON.stringify(fs))}catch(e){console.error('ERR',e.message)}})")
  curl -s -b "$COOKIE_JAR" -H "$AUTH" -H "Content-Type: application/json" -X PUT "$BASE/api/$route/$id" \
    -d "$(node -e "process.stdout.write(JSON.stringify({formState:$fs}))")" --max-time 60 >/dev/null
}

verify_report() {
  local route="$1" id="$2" label="$3"
  echo "--- $label ($id) ---"
  curl -s -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/$route/$id" --max-time 60 | node -e "
let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{
  try{
    const r=JSON.parse(d);
    const fs=typeof r.formState==='string'?JSON.parse(r.formState):r.formState;
    const reg=fs.registerRows||[];
    const entered=reg.filter(x=>(x.rowColumnNo||'').trim()||(x.tubeNo||'').trim()||(x.observation||'').trim()||x.result).length;
    const completed=reg.filter(x=>x.result).length;
    console.log('  register entered:',entered,'| completed:',completed);
    console.log('  persisted observationQuantities.TOTAL:',JSON.stringify(fs.observationQuantities?.TOTAL),'(expect \"4\")');
    console.log('  persisted observationQuantities.INSPECTED:',JSON.stringify(fs.observationQuantities?.INSPECTED),'(expect \"3\")');
    console.log('  persisted equipment.totalNoOfTubes:',JSON.stringify(fs.equipment?.totalNoOfTubes),'(expect \"4\")');
    const ok = fs.observationQuantities?.TOTAL==='4' && fs.observationQuantities?.INSPECTED==='3' && fs.equipment?.totalNoOfTubes==='4';
    console.log('  RESULT:', ok?'PASS ✓':'FAIL ✗');
  }catch(e){console.log('  ERR',e.message)}
});"
  # PDF check
  local pdf="/tmp/${label}-autocalc.pdf"
  curl -s -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/$route/$id/pdf" --max-time 120 -o "$pdf" -w "  PDF HTTP %{http_code} | %{size_download} bytes\n"
  pdftotext -layout "$pdf" /tmp/${label}-autocalc.txt 2>/dev/null
  echo "  PDF 'Total No. of Tubes' occurrences:"
  grep -nE "Total No\. of Tubes" /tmp/${label}-autocalc.txt | head -4
  echo "  PDF shows '4' near Total? :"
  grep -A1 "Total No. of Tubes" /tmp/${label}-autocalc.txt | grep -E "^\s*4\s|$" | head -3
}

echo "=== Create temp ECT + RFET reports ==="
ECT_ID=$(create_report "ect" "$RN_ECT"); echo "ECT id: $ECT_ID"
RFET_ID=$(create_report "rfet" "$RN_RFET"); echo "RFET id: $RFET_ID"

if [ -n "$ECT_ID" ] && [ -n "$RFET_ID" ]; then
  echo ""
  echo "=== Save register rows (triggers normalize auto-calc) ==="
  put_register_rows "ect" "$ECT_ID"
  put_register_rows "rfet" "$RFET_ID"
  echo ""
  verify_report "ect" "$ECT_ID" "ECT"
  echo ""
  verify_report "rfet" "$RFET_ID" "RFET"
  echo ""
  echo "=== Word export check (no errors) ==="
  for r in "ect/$ECT_ID" "rfet/$RFET_ID"; do
    CODE=$(curl -s -o /dev/null -w "%{http_code}" -b "$COOKIE_JAR" -H "$AUTH" "$BASE/api/$r/word" --max-time 120)
    echo "  /api/$r/word -> HTTP $CODE"
  done
fi

echo ""
echo "=== Cleanup: delete temp reports ==="
for r in "ect/$ECT_ID" "rfet/$RFET_ID"; do
  [ -n "$ECT_ID" ] || [ -n "$RFET_ID" ] || continue
  curl -s -b "$COOKIE_JAR" -H "$AUTH" -X DELETE "$BASE/api/$r" --max-time 30 >/dev/null && echo "  deleted /api/$r"
done

echo ""
echo "=== dev.log errors? ==="
grep -iE "error|⨯|failed|TypeError|SyntaxError|Failed to compile" dev.log 2>/dev/null | grep -viE "prisma:query|prisma:engine|telemetry|deprecated|install-scripts" | tail -8
echo "(empty = none)"
