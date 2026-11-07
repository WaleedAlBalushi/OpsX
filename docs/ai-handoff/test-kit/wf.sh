# Throwaway-stack helper for Workflow Studio API checks.
JAR=$KIT/.jar
call() { curl -sS -b "$JAR" -c "$JAR" -X "$1" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${3:+-d "$3"} "http://127.0.0.1:5191/api$2"; }
