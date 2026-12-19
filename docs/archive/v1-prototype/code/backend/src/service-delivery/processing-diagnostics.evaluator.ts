import { database } from '../persistence/database';

// Only attribute a diagnostic to a customer if its data_host names an expected
// source mapped to the SAME integration. Shared errors remain unattributed.
export async function evaluateProcessingDiagnostics() {
  const scopes=await database.query(`
    SELECT DISTINCT b.environment_id,b.service_id,mc.id AS processing_id,
      mc.pipeline_stage,ar.id AS rule_id
    FROM service_baselines b
    JOIN baseline_items bi ON bi.baseline_id=b.id
    JOIN managed_components mc ON mc.id=bi.component_id
      AND mc.pipeline_stage='PROCESSING'
      AND mc.metadata->>'logicalOnly'='true'
    JOIN assurance_rules ar ON ar.rule_key='SPLUNK_PROCESSING_DIAGNOSTIC'
      AND ar.enabled=TRUE
    WHERE b.status='ACTIVE' AND b.service_id IS NOT NULL
      AND (b.effective_from IS NULL OR b.effective_from<=NOW())
      AND (b.effective_to IS NULL OR b.effective_to>NOW())
  `);
  const events=await database.query(`
    SELECT id,integration_id,classification,message,observed_at
    FROM operational_events
    WHERE event_type='SPLUNK_DIAGNOSTIC'
      AND classification IN ('WARNING','CRITICAL')
      AND observed_at>=NOW()-INTERVAL '15 minutes'
      AND message ILIKE '%data_host=%'
    ORDER BY observed_at DESC LIMIT 500
  `);
  let matched=0;
  for(const scope of scopes.rows) {
    const sources=await database.query(`
      SELECT DISTINCT mc.name,erm.integration_id
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id=b.id AND bi.item_type='SOURCE_FRESHNESS'
      JOIN managed_components mc ON mc.id=bi.component_id
      JOIN external_resource_mappings erm ON erm.managed_component_id=mc.id
      WHERE b.environment_id=$1 AND b.service_id=$2 AND b.status='ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from<=NOW())
        AND (b.effective_to IS NULL OR b.effective_to>NOW())
    `,[scope.environment_id,scope.service_id]);
    const permitted=new Set(sources.rows.map(r=>`${r.integration_id}|${r.name}`));
    const evidence=events.rows.filter(event=>{
      const host=/(?:^|[\s,])data_host=([^\s,]+)/i.exec(String(event.message))?.[1];
      return host && permitted.has(`${event.integration_id}|${host}`);
    });
    const latest=evidence[0];
    const status=evidence.some(e=>e.classification==='CRITICAL')?'CRITICAL'
      :evidence.length?'WARNING':'UNKNOWN';
    const saved=await database.query(`
      INSERT INTO assurance_results (
       environment_id,service_id,managed_component_id,rule_id,
       check_type,pipeline_stage,status,data_confidence,
       actual_snapshot,reason,observed_at,evaluated_at
      ) VALUES($1,$2,$3,$4,'PROCESSING_DIAGNOSTIC','PROCESSING',
       $5,$6,$7,$8,$9,NOW()) RETURNING id
    `,[scope.environment_id,scope.service_id,scope.processing_id,scope.rule_id,
      status,evidence.length?'PARTIAL':'UNAVAILABLE',
      JSON.stringify({matchingDiagnosticCount:evidence.length,attributedBy:'data_host',
       evidenceWindowMinutes:15,simulation:true}),
      evidence.length?`Splunk processing warning(s) for a mapped source: ${evidence.length}.`
        :'No source-attributed processing warnings; processing health is unverified.',
      latest?.observed_at??null]);
    for(const event of evidence.slice(0,20)) {
      await database.query(`
        INSERT INTO assurance_result_events(assurance_result_id,operational_event_id)
        VALUES($1,$2) ON CONFLICT DO NOTHING
      `,[saved.rows[0].id,event.id]);
    }
    matched+=evidence.length;
  }
  console.log(`Processing evidence: ${scopes.rows.length} scopes, ${matched} attributed warning(s)`);
}
