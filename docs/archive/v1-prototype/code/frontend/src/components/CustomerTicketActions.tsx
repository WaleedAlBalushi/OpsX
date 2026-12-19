import { useState } from 'react';
import InternalIssueNotes from './InternalIssueNotes';

export default function CustomerTicketActions({id,state,acknowledgedBy,assignedTo,onChanged}:{
  id:string;state:string;acknowledgedBy:string|null;assignedTo:string|null;
  onChanged:()=>void;
}) {
  const [operator,setOperator]=useState('');
  const [assignee,setAssignee]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function action(type:'acknowledge'|'assign',name:string) {
    if(!name.trim()) return;
    setBusy(true);setMessage('');
    try {
      const result=await fetch(`/api/customer-issues/${id}/${type}`,{
        method:'PATCH',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(type==='acknowledge'?{operator:name.trim()}:{assignee:name.trim()}),
      });
      if(!result.ok) throw new Error(`Ticket update failed (${result.status})`);
      setMessage(type==='acknowledge'?'Acknowledged':'Assigned');
      onChanged();
    } catch(e) {setMessage(e instanceof Error?e.message:'Unable to update ticket');}
    finally {setBusy(false);}
  }
  return (
    <div className="soc-ticket-ownership">
      <p>Acknowledged: <strong>{acknowledgedBy??'Nobody'}</strong> ·
        Assigned: <strong>{assignedTo??'Unassigned'}</strong></p>
      {state==='OPEN' && (
        <div className="soc-ticket-action-grid">
          {!acknowledgedBy && <div className="soc-ticket-action-form">
            <label>Engineer name</label>
            <input maxLength={80} value={operator} onChange={e=>setOperator(e.target.value)}/>
            <button disabled={busy||!operator.trim()} onClick={()=>void action('acknowledge',operator)}>Acknowledge</button>
          </div>}
          <div className="soc-ticket-action-form">
            <label>Assign to</label>
            <input maxLength={80} value={assignee} onChange={e=>setAssignee(e.target.value)}/>
            <button disabled={busy||!assignee.trim()} onClick={()=>void action('assign',assignee)}>Assign</button>
          </div>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <InternalIssueNotes issueId={id} onChanged={onChanged} scope="customer" />
    </div>
  );
}
