import React,{useState} from 'react';
import type {AssignmentBrief,AssignmentConfig,RubricCriterion} from '../shared/assignment';
import {BriefPicker} from './BriefPicker';

export type AssignmentDraft={brief:AssignmentBrief|null;durationDays:number;emailSubject:string;emailBody:string;rubric:RubricCriterion[]};

export const assignmentDraft=(existing?:AssignmentConfig|null):AssignmentDraft=>({
 brief:existing?.brief??null,
 durationDays:existing?.durationDays??7,
 emailSubject:existing?.emailSubject??'',
 emailBody:existing?.emailBody??'',
 rubric:existing?.rubric?.length?existing.rubric.map(r=>({...r})):[{title:'',weight:25,description:''}]
});

export function draftProblem(draft:AssignmentDraft):string|null{
 if(!draft.brief)return 'Upload the assignment PDF or provide a link to it.';
 if(!(draft.durationDays>=1&&draft.durationDays<=90))return 'Completion days must be between 1 and 90.';
 if(draft.emailSubject.trim().length<3)return 'Write the covering email subject.';
 if(draft.emailBody.trim().length<10)return 'Write the covering email body.';
 if(draft.rubric.some(r=>r.title.trim().length<3))return 'Give every rubric criterion a name of at least 3 characters.';
 if(draft.rubric.some(r=>!(r.weight>=1&&r.weight<=100)))return 'Rubric weights must be between 1 and 100.';
 return null;
}

export const draftConfig=(draft:AssignmentDraft):AssignmentConfig=>({
 brief:draft.brief!,
 durationDays:draft.durationDays,
 emailSubject:draft.emailSubject.trim(),
 emailBody:draft.emailBody.trim(),
 rubric:draft.rubric.map(r=>({title:r.title.trim(),weight:r.weight,description:r.description?.trim()??''}))
});

/** Brief, deadline, covering email and rubric controls, shared by the position editor and the assignment library sheet. */
export function AssignmentFields({draft,onChange,busy,api}:{draft:AssignmentDraft;onChange:(next:AssignmentDraft)=>void;busy:boolean;api:(path:string,body?:unknown)=>Promise<any>}){
 const {brief,durationDays,emailSubject,emailBody,rubric}=draft;
 const set=(patch:Partial<AssignmentDraft>)=>onChange({...draft,...patch});
 const due=(days:number)=>{
  const d=new Date();d.setDate(d.getDate()+days);
  return d.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
 };
 return <>
  <BriefPicker api={api} value={brief} onChange={value=>set({brief:value})} disabled={busy}/>
  <label>Completion days<input type="number" min="1" max="90" value={durationDays} onChange={e=>set({durationDays:Number(e.target.value)})}/><small>Deadline is calculated as send date + days{durationDays>=1?` (e.g. ${due(durationDays)})`:''}.</small></label>
  <label className="wide">Covering email subject<input value={emailSubject} onChange={e=>set({emailSubject:e.target.value})} placeholder="Your assignment for {role}"/></label>
  <label className="wide">Covering email body<textarea rows={4} value={emailBody} onChange={e=>set({emailBody:e.target.value})}/><small>The brief PDF is attached to this email; a link brief is added to its end.</small></label>
  <fieldset className="wide"><legend>Evaluation rubric</legend>
   {rubric.map((row,i)=><div className="rubric-row" key={i}>
    <input aria-label={`Criterion ${i+1} title`} placeholder="e.g. Code quality" value={row.title} onChange={e=>set({rubric:rubric.map((r,j)=>j===i?{...r,title:e.target.value}:r)})}/>
    <input aria-label={`Criterion ${i+1} weight`} type="number" min="1" max="100" value={row.weight} onChange={e=>set({rubric:rubric.map((r,j)=>j===i?{...r,weight:Number(e.target.value)}:r)})}/>
    <input aria-label={`Criterion ${i+1} description`} placeholder="What good looks like" value={row.description} onChange={e=>set({rubric:rubric.map((r,j)=>j===i?{...r,description:e.target.value}:r)})}/>
    {rubric.length>1&&<button type="button" className="secondary" onClick={()=>set({rubric:rubric.filter((_,j)=>j!==i)})}>Remove</button>}
   </div>)}
   <button type="button" className="secondary" onClick={()=>set({rubric:[...rubric,{title:'',weight:25,description:''}]})}>Add criterion</button>
  </fieldset>
 </>;
}

/** Manager-facing editor for a position's take-home assignment: brief, deadline, covering email and rubric. */
export function AssignmentEditor({position,busy,api,onSave}:{position:any;busy:boolean;api:(path:string,body?:unknown)=>Promise<any>;onSave:(config:AssignmentConfig)=>void}){
 const existing:AssignmentConfig|null=position.assignment_config??null;
 const [open,setOpen]=useState(false);
 const [draft,setDraft]=useState<AssignmentDraft>(()=>assignmentDraft(existing));
 const [sent,setSent]=useState<string|null>(null);
 const [error,setError]=useState('');
 if(!open)return <p className="assignment-actions"><button className="secondary" onClick={()=>setOpen(true)}>{existing?'Edit assignment brief':'Add assignment stage'}</button>{existing&&<small>Configured · version {position.assignment_config_version}</small>}</p>;
 const save=()=>{
  const problem=draftProblem(draft);
  if(problem){setError(problem);return;}
  setError('');
  void onSave(draftConfig(draft));
  setSent(`Assignment saved. Candidates moved to "Assignment Sent" get this email automatically; deadline = send date + ${draft.durationDays} day(s).`);
 };
 return <div className="job-form assignment-editor">
  <h3>Assignment stage</h3>
  <AssignmentFields draft={draft} onChange={setDraft} busy={busy} api={api}/>
  <button type="button" disabled={busy} onClick={save}>Save assignment</button>
  {error&&<small role="alert" className="error">{error}</small>}
  {sent&&<small role="status">{sent}</small>}
 </div>;
}
