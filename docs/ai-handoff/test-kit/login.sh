# Throwaway stack only: sign the test admin in again (password + current TOTP from the stored, sealed secret).
SC=$(dirname "$(readlink -f "$0")"); JAR=$SC/.jar; BASE=http://127.0.0.1:5191/api
call() { curl -sS -b "$JAR" -c "$JAR" -X "$1" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${3:+-d "$3"} "$BASE$2"; }
rm -f "$JAR"
call POST /auth/login '{"email":"admin@lab.io","password":"long-password-123"}' >/dev/null
CT=$(printf '\\pset tuples_only on\nselect mfa_secret_enc from users where email = '"'"'admin@lab.io'"'"';\n' | bash $SC/stack.sh sql | tr -d ' \n')
CODE=$(docker compose -p opsx-v2-ui --env-file "$SC/.env" -f "$HOME/OpsX-v2/deploy/docker-compose.yml" exec -T api node -e "const {open}=require('./dist/security/secretbox.js');const t=require('./dist/security/totp.js');console.log(t.totpAt(open(process.argv[1]),t.currentStep()))" "$CT")
call POST /auth/mfa/verify "{\"code\":\"$CODE\"}" | cut -c1-40; echo
