#!/usr/bin/env bash
# End-to-end login + authenticated API verification for ArunTech
set -u
BASE="http://localhost:3000"
COOKIE_JAR="/tmp/aruntech-cookies.txt"
rm -f "$COOKIE_JAR"

echo "=== 1. Login as admin@inspections.demo ==="
LOGIN_RESP=$(curl -s -c "$COOKIE_JAR" -X POST "$BASE/api/auth" \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@inspections.demo","password":"admin123"}' \
  --max-time 60)
echo "$LOGIN_RESP" | head -c 400
echo ""
USER_ID=$(echo "$LOGIN_RESP" | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{console.log(JSON.parse(d).id||'')}catch(e){console.log('')}})")
echo "  -> session userId: ${USER_ID:-<none>}"

if [ -z "$USER_ID" ]; then
  echo "LOGIN FAILED — aborting."
  exit 1
fi

AUTH_HDR="Authorization: Bearer $USER_ID"

echo ""
echo "=== 2. GET /api/auth (session re-hydration) ==="
curl -s -b "$COOKIE_JAR" -H "$AUTH_HDR" "$BASE/api/auth" --max-time 60 | head -c 300
echo ""

echo ""
echo "=== 3. Authenticated API routes (admin) ==="
for route in "/api/dashboard" "/api/admin-summary" "/api/clients" "/api/plants" "/api/users" "/api/pipeline-inspections" "/api/equipment"; do
  CODE=$(curl -s -o /tmp/aruntech-body.txt -w "%{http_code}" -b "$COOKIE_JAR" -H "$AUTH_HDR" "$BASE$route" --max-time 60)
  SIZE=$(wc -c < /tmp/aruntech-body.txt)
  SNIPPET=$(head -c 90 /tmp/aruntech-body.txt | tr '\n' ' ')
  printf "  %-32s HTTP %s | %5s bytes | %s\n" "$route" "$CODE" "$SIZE" "$SNIPPET"
done

echo ""
echo "=== 4. Static assets (logos / images) ==="
for asset in "/aruntech-logo.png" "/logo.svg" "/favicon.ico" "/images/report-categories/piping.jpg"; do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE$asset" --max-time 30)
  printf "  %-40s HTTP %s\n" "$asset" "$CODE"
done

echo ""
echo "=== 5. Storage-served client logo (via /api/client-logo) ==="
# Pick the first client slug from the clients API
FIRST_SLUG=$(curl -s -b "$COOKIE_JAR" -H "$AUTH_HDR" "$BASE/api/clients" --max-time 60 \
  | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{try{const j=JSON.parse(d);const arr=Array.isArray(j)?j:(j.clients||j.data||[]);console.log(arr[0]?.slug||arr[0]?.id||'')}catch(e){console.log('')}})")
if [ -n "$FIRST_SLUG" ]; then
  echo "  first client slug: $FIRST_SLUG"
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -b "$COOKIE_JAR" -H "$AUTH_HDR" "$BASE/api/client-logo/$FIRST_SLUG" --max-time 30)
  printf "  /api/client-logo/%-20s HTTP %s\n" "$FIRST_SLUG" "$CODE"
fi

echo ""
echo "=== 6. Logout ==="
curl -s -b "$COOKIE_JAR" -X DELETE "$BASE/api/auth" --max-time 30 | head -c 100
echo ""
echo "=== VERIFICATION COMPLETE ==="
