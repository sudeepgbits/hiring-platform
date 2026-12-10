import React,{useState} from 'react';
import type {AssignmentBrief,AssignmentConfig,RubricCriterion} from '../shared/assignment';
import {BriefPicker} from './BriefPicker';

/** Manager-facing editor for a position's take-home assignment: brief, deadline, covering email and rubric. */
export function AssignmentEditor({position,busy,api,onSave}:{position:any;busy:boolean;api:(path:string,body?:unknown)=>Promise<any>;onSave:(config:AssignmentConfig)=>void}){
 const existing:AssignmentConfig|null=position.assignment_config??null;
 const [open,setOpen]=useState(false);
 const [brief,setBrief]=useState<AssignmentBrief|null>(existing?.brief??null);
 const [rows,setRows]=useState<RubricCriterion[]>(existing?.rubric??[{title:'',weight:25,description:''}]);
 const [sent,setSent]=useState<string|null>(null);
 const [error,setError]=useState('');
 if(!open)return <p className="assignment-actions"><button className="secondary" onClick={()=>setOpen(true)}>{existing?'Edit assignment brief':'Add assignment stage'}</button>{existing&&<small>Configured · version {position.assignment_config_version}</small>}</p>;
 const due=(days:number)=>{
  const d=new Date();d.setDate(d.getDate()+days);
  return d.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
 };
 return <form className="job-form assignment-editor" onSubmit={e=>{
  e.preventDefault();
  const data=new FormData(e.currentTarget);
  const days=Number(data.get('durationDays'));
  if(!brief){setError('Upload the assignment PDF or provide a link to it.');return;}
  setError('');
  void onSave({
   brief,
   durationDays:days,
   emailSubject:String(data.get('emailSubject')),
   emailBody:String(data.get('emailBody')),
   rubric:rows.map(r=>({...r,title:r.title||'Untitled criterion',description:r.description??''}))
  });
  setSent(`Assignment saved. Candidates moved to "Assignment Sent" get this email automatically; deadline = send date + ${days} day(s), e.g. ${due(days)}.`);
 }}>
  <h3>Assignment stage</h3>
  <BriefPicker api={api} value={brief} onChange={setBrief} disabled={busy}/>
  <label>Completion days<input name="durationDays" type="number" min="1" max="90" defaultValue={existing?.durationDays??7} required/><small>Deadline is calculated as send date + days.</small></label>
  <label className="wide">Covering email subject<input name="emailSubject" minLength={3} defaultValue={existing?.emailSubject} required placeholder="Your assignment for {role}"/></label>
  <label className="wide">Covering email body<textarea name="emailBody" rows={4} minLength={10} defaultValue={existing?.emailBody} required/><small>The brief PDF is attached to this email; a link brief is added to its end.</small></label>
  <fieldset className="wide"><legend>Evaluation rubric</legend>
   {rows.map((row,i)=><div className="rubric-row" key={i}>
    <input aria-label={`Criterion ${i+1} title`} placeholder="e.g. Code quality" value={row.title} onChange={e=>setRows(rows.map((r,j)=>j===i?{...r,title:e.target.value}:r))} required minLength={3}/>
    <input aria-label={`Criterion ${i+1} weight`} type="number" min="1" max="100" value={row.weight} onChange={e=>setRows(rows.map((r,j)=>j===i?{...r,weight:Number(e.target.value)}:r))} required/>
    <input aria-label={`Criterion ${i+1} description`} placeholder="What good looks like" value={row.description} onChange={e=>setRows(rows.map((r,j)=>j===i?{...r,description:e.target.value}:r))}/>
    {rows.length>1&&<button type="button" className="secondary" onClick={()=>setRows(rows.filter((_,j)=>j!==i))}>Remove</button>}
   </div>)}
   <button type="button" className="secondary" onClick={()=>setRows([...rows,{title:'',weight:25,description:''}])}>Add criterion</button>
  </fieldset>
  <button disabled={busy}>Save assignment</button>
  {error&&<small role="alert" className="error">{error}</small>}
  {sent&&<small role="status">{sent}</small>}
 </form>;
}
