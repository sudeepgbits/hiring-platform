import React,{useState} from 'react';
import {JourneyEditor,type JourneyDraft,type TeamMember} from './JourneyEditor';

export type PositionDraft={
 title:string;location:string;description:string;compensationAmount:number;compensationPeriod:'YEARLY'|'MONTHLY';
 currency:'INR'|'USD'|'EUR'|'GBP';equityPercentage:number|null;skills:string[];journey:JourneyDraft[];
};

/** One form for creating a position and for editing it later, journey included. */
export function PositionForm({busy,api,team,initial,submitLabel,onSubmit}:{
 busy:boolean;api:(path:string,body?:unknown)=>Promise<any>;team:TeamMember[];
 initial?:any;submitLabel:string;onSubmit:(draft:PositionDraft)=>void;
}){
 const [journey,setJourney]=useState<JourneyDraft[]>(initial?.journey??[
  {kind:'SHORTLIST',title:'Shortlisting',members:[]},
  {kind:'INTERVIEW',title:'Interview 1',members:[]}
 ]);
 const [error,setError]=useState('');
 return <form className="job-form" onSubmit={e=>{
  e.preventDefault();
  const raw:any=Object.fromEntries(new FormData(e.currentTarget));
  if(!journey.length){setError('Add at least the shortlisting step to the hiring journey.');return;}
  if(journey.some(step=>step.kind==='ASSIGNMENT'&&!step.assignment)){setError('Set the brief and rubric for every assignment step.');return;}
  setError('');
  onSubmit({
   title:String(raw.title).trim(),location:String(raw.location).trim(),description:String(raw.description).trim(),
   compensationAmount:Number(raw.compensationAmount),compensationPeriod:raw.compensationPeriod,currency:raw.currency,
   equityPercentage:raw.equityPercentage===''?null:Number(raw.equityPercentage),
   skills:String(raw.skills).split(',').map((skill:string)=>skill.trim()).filter(Boolean),
   journey:journey.map(step=>({...step,members:[...new Set(step.members)],assignment:step.kind==='ASSIGNMENT'?step.assignment??null:null}))
  });
 }}>
  <label>Job title<input name="title" minLength={3} maxLength={200} defaultValue={initial?.title} required/></label>
  <label>Location<input name="location" minLength={2} maxLength={200} defaultValue={initial?.location} required/></label>
  <label>Compensation amount<input type="number" min="0" step="0.01" name="compensationAmount" defaultValue={initial?.compensation_amount??''} required/></label>
  <label>Compensation period<select name="compensationPeriod" defaultValue={initial?.compensation_period??'YEARLY'}><option value="YEARLY">Yearly</option><option value="MONTHLY">Monthly</option></select></label>
  <label>Currency<select name="currency" defaultValue={initial?.currency??'INR'}><option>INR</option><option>USD</option><option>EUR</option><option>GBP</option></select></label>
  <label>Equity percentage (optional)<input type="number" min="0" max="100" step="0.0001" name="equityPercentage" defaultValue={initial?.equity_percentage??''}/></label>
  <label className="wide">Skills<input name="skills" placeholder="Python, PostgreSQL, AWS" defaultValue={(initial?.skills??[]).join(', ')} required/></label>
  <label className="wide">Job description<textarea name="description" minLength={20} rows={4} defaultValue={initial?.description} required/></label>
  <fieldset className="wide journey-fieldset">
   <legend>Hiring journey</legend>
   <JourneyEditor steps={journey} onChange={setJourney} team={team} busy={busy} api={api} lockedCount={initial?.lockedSteps??0}/>
  </fieldset>
  {error&&<small role="alert" className="error">{error}</small>}
  <button disabled={busy}>{submitLabel}</button>
 </form>;
}
