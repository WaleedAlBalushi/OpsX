import { Controller,Get,Param,ParseUUIDPipe } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('pipeline-probes')
export class PipelineProbesController {
  @Get(':environmentId/:serviceId')
  async list(
    @Param('environmentId',new ParseUUIDPipe()) environmentId: string,
    @Param('serviceId',new ParseUUIDPipe()) serviceId: string,
  ) {
    const result=await database.query(`
      SELECT DISTINCT ON (mc.id)
        mc.name AS component,mc.pipeline_stage AS stage,
        t.enabled,t.host,t.port,
        r.status,r.latency_ms AS "latencyMs",r.observed_at AS "observedAt"
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id=b.id
        AND bi.item_type='PIPELINE_MONITORING'
      JOIN managed_components mc ON mc.id=bi.component_id
      LEFT JOIN pipeline_probe_targets t ON t.component_id=mc.id
      LEFT JOIN LATERAL (
        SELECT status,latency_ms,observed_at FROM pipeline_probe_results
        WHERE target_id=t.id ORDER BY observed_at DESC,id DESC LIMIT 1
      ) r ON TRUE
      WHERE b.environment_id=$1 AND b.service_id=$2 AND b.status='ACTIVE'
        AND (b.effective_from IS NULL OR b.effective_from<=NOW())
        AND (b.effective_to IS NULL OR b.effective_to>NOW())
      ORDER BY mc.id,b.version DESC
    `,[environmentId,serviceId]);
    return {stages:result.rows.map(r=>({
      component:r.component,stage:r.stage,
      configured:Boolean(r.host),enabled:r.enabled===true,
      endpoint:r.host?`${r.host}:${r.port}`:null,
      reachability:r.enabled===true && r.observedAt &&
        Date.now()-new Date(r.observedAt).getTime()<=180000 &&
        Date.now()-new Date(r.observedAt).getTime()>=-60000
        ? r.status:'UNKNOWN',
      latencyMs:r.latencyMs,observedAt:r.observedAt,
    })),note:'TCP reachability is not collector-forwarding, VPN tunnel, or application health.'};
  }
}
