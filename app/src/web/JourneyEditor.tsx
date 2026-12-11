import React,{useState} from 'react';
import {AssignmentPicker} from './AssignmentLibrary';
import type {AssignmentConfig} from '../shared/assignment';
import {MAX_STEPS,STEP_KINDS,type StepKind} from '../shared/journey';

export type TeamMember={email:string;display_name:string;role:string};
export type JourneyDraft={id?:string;kind:StepKind;title:string;members:string[];assignment?:AssignmentConfig|null};

const KIND_LABEL:Record<StepKind,string>={SHORTLIST:'Shortlisting',ASSIGNMENT:'Assignment',INTERVIEW:'Interview',HR:'HR round'};

/** The hiring journey: ordered steps, each with the teammates who own it. */
export function JourneyEditor({steps,onChange,team,busy,api,lockedCount=0}:{
 steps:JourneyDraft[];onChange:(steps:JourneyDraft[])=>void;team:TeamMember[];busy:boolean;
 api:(path:string,body?:unknown)=>Promise<any>;lockedCount?:number;
}){
 const [adding,setAdding]=useState<StepKind>('INTERVIEW');
 const [invite,setInvite]=useState<Record<number,string>>({});
 const set=(index:number,patch:Partial<JourneyDraft>)=>onChange(steps.map((step,i)=>i===index?{...step,...patch}:step));
 const swap=(index:number,delta:number)=>{
  const next=[...steps];const target=index+delta;
  if(target<0||target>=next.length)return;
  [next[index],next[target]]=[next[target],next[index]];onChange(next);
 };
 const add=()=>onChange([...steps,{
  kind:adding,
  title:adding==='INTERVIEW'?`Interview ${steps.filter(s=>s.kind==='INTERVIEW').length+1}`:KIND_LABEL[adding],
  members:[]
 }]);
 return <div className="journey-editor wide">
  <p className="journey-hint">Shortlisting is always the first step. Add the assignment and interview steps this role runs through, and pick who from the hiring team owns each one.</p>
  <ol className="journey-steps">
   {steps.map((step,index)=>{
    const locked=index<lockedCount;
    return <li className="journey-step" key={step.id??index} data-kind={step.kind}>
     <span className="journey-index">{index+1}</span>
     <div className="journey-step-main">
      <label>Step type<select value={step.kind} disabled={busy||locked||index===0}
       onChange={e=>set(index,{kind:e.target.value as StepKind,assignment:undefined})}>
       {STEP_KINDS.map(kind=><option key={kind} value={kind} disabled={kind==='SHORTLIST'}>{KIND_LABEL[kind]}</option>)}
      </select></label>
      <label>Step name<input value={step.title} minLength={2} maxLength={120} required disabled={busy}
       onChange={e=>set(index,{title:e.target.value})}/></label>
     </div>
     <div className="journey-step-members">
      <p className="journey-step-members-title">{step.members.length?`${step.members.length} teammate(s) assigned`:'Assign teammates'}</p>
      <div className="journey-step-members-body">
       {team.length>0&&<div className="member-choices">{team.map(member=><label key={member.email} className="checkbox-row">
        <input type="checkbox" checked={step.members.includes(member.email)} disabled={busy}
         onChange={e=>set(index,{members:e.target.checked?[...step.members,member.email]:step.members.filter(email=>email!==member.email)})}/>
        <span className="member-name">{member.display_name&&member.display_name!==member.email?`${member.display_name} · ${member.email}`:member.email}</span>
       </label>)}</div>}
       <div className="journey-invite">
        <label>Someone else<input type="email" value={invite[index]??''} placeholder="colleague@company.com" disabled={busy}
         onChange={e=>setInvite({...invite,[index]:e.target.value})}/></label>
        <button type="button" className="secondary" disabled={busy} onClick={()=>{
         const email=(invite[index]??'').trim().toLowerCase();
         if(!email.includes('@'))return;
         if(!step.members.includes(email))set(index,{members:[...step.members,email]});
         setInvite({...invite,[index]:''});
        }}>Assign</button>
       </div>
       {step.members.map(email=><span className="member-chip" key={email}>{email}<button type="button" aria-label={`Unassign ${email}`} disabled={busy}
        onClick={()=>set(index,{members:step.members.filter(m=>m!==email)})}>×</button></span>)}
      </div>
     </div>
     {step.kind==='ASSIGNMENT'&&<div className="journey-step-assignment">
      <AssignmentPicker key={step.id??`new-${index}`} busy={busy} api={api} value={step.assignment??null}
       onSelect={config=>set(index,{assignment:config})}/>
     </div>}
     {!locked&&<div className="journey-step-actions">
      <button type="button" className="secondary" disabled={busy||index===0} onClick={()=>swap(index,-1)}>Move up</button>
      <button type="button" className="secondary" disabled={busy||index===steps.length-1} onClick={()=>swap(index,1)}>Move down</button>
      <button type="button" className="secondary" disabled={busy||index===0} onClick={()=>onChange(steps.filter((_,i)=>i!==index))}>Remove step</button>
     </div>}
     {locked&&<small className="journey-locked">Candidates have reached this step, so it stays in place.</small>}
    </li>;
   })}
  </ol>
  <div className="journey-add">
   <label>Add a step<select value={adding} onChange={e=>setAdding(e.target.value as StepKind)} disabled={busy||steps.length>=MAX_STEPS}>
    <option value="ASSIGNMENT">Assignment</option><option value="INTERVIEW">Interview</option><option value="HR">HR round</option>
   </select></label>
   <button type="button" className="secondary" disabled={busy||steps.length>=MAX_STEPS} onClick={add}>Add step</button>
  </div>
 </div>;
}
