. $KIT/wf.sh
W=$1; R=$(call POST /workflows/$W/runs "$2"); RID=$(echo $R | sed -E 's/.*"id":"([^"]+)".*/\1/'); echo "$R" | cut -c1-200
for i in $(seq 1 40); do S=$(call GET /workflow-runs/$RID | python3 -c "import json,sys; print(json.load(sys.stdin).get('status'))" 2>/dev/null); [ "$S" != queued ] && [ "$S" != running ] && break; sleep 2; done
call GET /workflow-runs/$RID | python3 -c "
import json,sys; d=json.load(sys.stdin)
print('status', d.get('status'), 'summary', json.dumps(d.get('summary'))[:300])
for s in d.get('steps',[]): print(' ', s['target_key'][:14], s['node_id'], s['status'], s['port'], (s['error'] or '')[:120], json.dumps(s['evidence'])[:170] if s['evidence'] else '', json.dumps(s['output'])[:110])"
