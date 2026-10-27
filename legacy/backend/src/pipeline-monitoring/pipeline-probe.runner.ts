import { createConnection } from 'node:net';
import { database } from '../persistence/database';

function tcpProbe(host: string, port: number, timeoutMs: number): Promise<{status: string; latency: number; error: string|null}> {
  return new Promise(resolve => {
    const start=Date.now();
    const socket=createConnection({host,port});
    let finished=false;
    const done=(status: string, error: string|null) => {
      if(finished) return;
      finished=true;
      socket.destroy();
      resolve({status,latency:Date.now()-start,error});
    };
    socket.setTimeout(timeoutMs,()=>done('UNREACHABLE','TCP timeout'));
    socket.once('connect',()=>done('REACHABLE',null));
    socket.once('error',err=>done('UNREACHABLE',err.message.slice(0,200)));
  });
}

export async function runPipelineProbes() {
  const targets=await database.query(`
    SELECT DISTINCT t.id,t.component_id,t.host,t.port,t.timeout_ms,
      b.environment_id,b.service_id,mc.pipeline_stage,
      ar.id AS rule_id
    FROM pipeline_probe_targets t
    JOIN managed_components mc ON mc.id=t.component_id
    JOIN baseline_items bi ON bi.component_id=mc.id
      AND bi.item_type='PIPELINE_MONITORING'
    JOIN service_baselines b ON b.id=bi.baseline_id
    JOIN assurance_rules ar ON ar.rule_key='LAB_PIPELINE_TCP' AND ar.enabled=TRUE
    WHERE t.enabled=TRUE AND mc.status='ACTIVE'
      AND b.status='ACTIVE'
      AND (b.effective_from IS NULL OR b.effective_from<=NOW())
      AND (b.effective_to IS NULL OR b.effective_to>NOW())
    LIMIT 40
  `);
  for(const t of targets.rows) {
    const result=await tcpProbe(String(t.host),Number(t.port),Number(t.timeout_ms));
    const saved=await database.query(`
      INSERT INTO pipeline_probe_results(target_id,status,latency_ms,error_message)
      VALUES ($1,$2,$3,$4) RETURNING observed_at
    `,[t.id,result.status,result.latency,result.error]);
    // A successful TCP connect proves only socket reachability.
    // It does NOT prove collector forwarding, tunnel health or service delivery.
    const status=result.status==='UNREACHABLE'?'WARNING':'UNKNOWN';
    await database.query(`
      INSERT INTO assurance_results (
       environment_id,service_id,managed_component_id,rule_id,
       check_type,pipeline_stage,status,data_confidence,
       actual_snapshot,reason,observed_at,evaluated_at
      ) VALUES($1,$2,$3,$4,'PIPELINE_MONITORING',$5,$6,'PARTIAL',$7,$8,$9,NOW())
    `,[t.environment_id,t.service_id,t.component_id,t.rule_id,t.pipeline_stage,status,
      JSON.stringify({type:'TCP_REACHABILITY',host:t.host,port:t.port,latencyMs:result.latency,
        reachable:result.status==='REACHABLE',simulation:true}),
      result.status==='REACHABLE'
        ? 'TCP endpoint reachable; collector/VPN operation not verified.'
        : `Configured lab TCP endpoint unreachable: ${result.error??'connection failed'}.`,
      saved.rows[0].observed_at]);
  }
  console.log(`Pipeline TCP probe checks: ${targets.rows.length} (reachability only)`);
}
