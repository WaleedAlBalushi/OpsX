import {useEffect,useState} from 'react';
import {getJson} from '../lib/api';
interface Stage {
  component:string;stage:string;configured:boolean;enabled:boolean;
  endpoint:string|null;reachability:string;observedAt:string|null;
}
export default function PipelineProbesPanel({environmentId,serviceId}:{environmentId:string;serviceId:string}) {
  const [data,setData]=useState<Stage[]>([]);
  const [error,setError]=useState('');
  useEffect(()=>{
    let mounted=true;let controller:AbortController|null=null;
    const load=async()=>{
      controller?.abort();const current=new AbortController();controller=current;
      try {
        const result=await getJson<{stages:Stage[]}>(
          `/pipeline-probes/${environmentId}/${serviceId}`,current.signal);
        if(mounted&&!current.signal.aborted){setData(result.stages);setError('');}
      } catch {if(mounted&&!current.signal.aborted)setError('Probe evidence unavailable');}
    };
    void load();const timer=window.setInterval(()=>void load(),30000);
    return ()=>{mounted=false;controller?.abort();window.clearInterval(timer);};
  },[environmentId,serviceId]);
  return <div style={{marginTop:16}}>
    <h4>Direct Endpoint Reachability</h4>
    <p className="muted">No configured probe means UNKNOWN. A reachable TCP port does not prove forwarding or tunnel health.</p>
    {error && <p role="alert">{error}</p>}
    {data.map(s=><p className="muted" key={`${s.stage}-${s.component}`}>
      <strong>{s.stage}</strong> — {s.component}: {' '}
      {s.enabled?s.reachability:'NOT CONFIGURED'}
      {s.endpoint?` (${s.endpoint})`:''}
      {s.observedAt?` · ${new Date(s.observedAt).toLocaleString()}`:''}
    </p>)}
  </div>;
}
