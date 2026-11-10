#!/usr/bin/env bash
# Throwaway check only: read-only token on the temporary Splunk, connected to the test OpsX stack.
set -Eeuo pipefail
SC=$(dirname "$(readlink -f "$0")"); JAR=$SC/.jar; BASE=http://127.0.0.1:5191/api; PW=$(cat $SC/.splpw)
call() { curl -sS -b "$JAR" -c "$JAR" -X "$1" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${3:+-d "$3"} "$BASE$2"; }
sp() { docker exec opsx-v2-check-splunk curl -sk -u "admin:$PW" "$@"; }
sp -X POST https://localhost:8089/services/data/indexes -d name=opsx_lab >/dev/null || true
sp -X POST https://localhost:8089/services/authorization/roles -d name=opsx_reader -d imported_roles=user -d capabilities=search -d capabilities=list_health -d capabilities=list_settings -d srchIndexesAllowed=opsx_lab -d srchIndexesAllowed=_internal -d srchIndexesAllowed=_introspection >/dev/null || true
sp -X POST https://localhost:8089/services/authentication/users -d name=opsx -d password="${PW}Rx1!" -d roles=opsx_reader >/dev/null || true
sp -X POST https://localhost:8089/services/admin/token-auth/tokens_auth -d disabled=false >/dev/null || true
sp -X POST https://localhost:8089/services/authorization/tokens -d name=x >/dev/null 2>&1 || true
TOK=$(sp -X POST "https://localhost:8089/services/authorization/tokens?output_mode=json" -d name=opsx -d audience=opsx | python3 -c 'import sys,json;print(json.load(sys.stdin)["entry"][0]["content"]["token"])')
FP=$(docker exec opsx-v2-check-splunk sh -c "/opt/splunk/bin/splunk cmd openssl s_client -connect localhost:8089 </dev/null 2>/dev/null | /opt/splunk/bin/splunk cmd openssl x509 -noout -fingerprint -sha256" | cut -d= -f2)
CID=$(cat $SC/.cust)
BODY=$(python3 -c 'import json,sys;print(json.dumps({"name":"Splunk check","kind":"splunk","host":"splunk01","port":8089,"useTls":True,"secret":sys.argv[1],"customerId":sys.argv[2]}))' "$TOK" "$CID")
KID=$(call POST /connections "$BODY" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
call POST "/connections/$KID/trust-certificate" "{\"fingerprint\":\"$FP\"}" >/dev/null
call POST "/connections/$KID/test" | grep -o '"name":"[A-Za-z ]*","state":"[a-z]*"' | tr '\n' ' '; echo
echo "$KID" > $SC/.kid
