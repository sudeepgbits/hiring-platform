import {z} from 'zod';
import {assignmentConfigSchema,type AssignmentConfig} from './assignment';

export const STEP_KINDS=['SHORTLIST','ASSIGNMENT','INTERVIEW','HR'] as const;
export type StepKind=typeof STEP_KINDS[number];
export type StepMember={id:string;email:string;displayName?:string|null;accountReady?:boolean};
export type JourneyStep={id:string;ordinal:number;kind:StepKind;title:string;assignment:AssignmentConfig|null;members:StepMember[]};
export type BoardColumn={stage:string;label:string;stepId:string;ordinal:number;kind:StepKind;state:'PENDING'|'SENT'|'RECEIVED'};

export const MAX_STEPS=20;

export const journeyInputSchema=z.array(z.object({
 id:z.uuid().optional(),
 kind:z.enum(STEP_KINDS),
 title:z.string().trim().min(2).max(120),
 members:z.array(z.email().transform(v=>v.toLowerCase())).max(20).default([]),
 assignment:assignmentConfigSchema.nullish()
})).min(1).max(MAX_STEPS);

export type JourneyInput=z.infer<typeof journeyInputSchema>;

/** Every position starts on shortlisting; the manager adds the rest of the journey. */
export function defaultJourney(assignment?:AssignmentConfig|null):JourneyInput{
 return [
  {kind:'SHORTLIST',title:'Shortlisting',members:[]},
  {kind:'ASSIGNMENT',title:'Assignment',members:[],assignment:assignment??null},
  {kind:'INTERVIEW',title:'Interview 1',members:[]},
  {kind:'INTERVIEW',title:'Interview 2',members:[]},
  {kind:'INTERVIEW',title:'Interview 3',members:[]},
  {kind:'HR',title:'HR round',members:[]}
 ];
}

export function validateJourney(steps:JourneyInput){
 if(!steps.length)throw Object.assign(new Error('Define at least the shortlisting step'),{statusCode:400});
 if(steps.length>MAX_STEPS)throw Object.assign(new Error(`A hiring journey has at most ${MAX_STEPS} steps`),{statusCode:400});
 if(steps[0].kind!=='SHORTLIST')throw Object.assign(new Error('Shortlisting is always the first step'),{statusCode:400});
 if(steps.filter(s=>s.kind==='SHORTLIST').length>1)throw Object.assign(new Error('A hiring journey has exactly one shortlisting step'),{statusCode:400});
 if(steps.filter(s=>s.kind==='HR').length>1)throw Object.assign(new Error('A hiring journey has at most one HR step'),{statusCode:400});
 const titles=steps.map(s=>s.title.toLowerCase());
 if(new Set(titles).size!==titles.length)throw Object.assign(new Error('Each step needs its own name'),{statusCode:400});
}

/**
 * Stage tokens are derived from the ordered steps, so the pipeline board, the
 * stored stage and the per-step assignments always agree: the assignment step
 * owns its SENT/RECEIVED pair, and the n-th interview owns INTERVIEW_n.
 */
export function columnsFor(steps:JourneyStep[] | JourneyInput[]):BoardColumn[]{
 const columns:BoardColumn[]=[];let assignments=0,interviews=0;
 const list=(steps as any[]).map((step,index)=>({...step,ordinal:typeof step.ordinal==='number'?step.ordinal:index+1,id:step.id??`step-${index+1}`}));
 list.sort((a,b)=>a.ordinal-b.ordinal).forEach(step=>{
  const ordinal=step.ordinal;
  const id=step.id;
  if(step.kind==='SHORTLIST')columns.push({stage:'SHORTLISTED',label:step.title,stepId:id,ordinal,kind:step.kind,state:'PENDING'});
  else if(step.kind==='ASSIGNMENT'){
   assignments+=1;
   const base=assignments===1?'ASSIGNMENT':`ASSIGNMENT_${assignments}`;
   columns.push({stage:`${base}_SENT`,label:step.title,stepId:id,ordinal,kind:step.kind,state:'SENT'});
   columns.push({stage:`${base}_RECEIVED`,label:`${step.title} received`,stepId:id,ordinal,kind:step.kind,state:'RECEIVED'});
  }
  else if(step.kind==='INTERVIEW'){interviews+=1;columns.push({stage:`INTERVIEW_${interviews}`,label:step.title,stepId:id,ordinal,kind:step.kind,state:'PENDING'});}
  else columns.push({stage:'HR_ROUND',label:step.title,stepId:id,ordinal,kind:step.kind,state:'PENDING'});
 });
 return columns;
}

export function columnFor(steps:JourneyStep[],stage:string):BoardColumn|null{
 return columnsFor(steps).find(c=>c.stage===stage)??null;
}

export function nextStage(steps:JourneyStep[],stage:string):string|null{
 const columns=columnsFor(steps);
 const index=columns.findIndex(c=>c.stage===stage);
 return index<0?null:columns[index+1]?.stage??null;
}

/** A step's members may act on a candidate sitting anywhere inside that step. */
export function stepOwning(steps:JourneyStep[],stage:string):JourneyStep|null{
 const column=columnFor(steps,stage);
 if(!column)return null;
 return steps.find(s=>s.id===column.stepId)??null;
}

export const stageLabels=(steps:JourneyStep[]):Record<string,string>=>{
 const labels:Record<string,string>={NEEDS_REVIEW:'Needs review',HIRED:'Hired',CLOSED:'Closed'};
 columnsFor(steps).forEach(c=>{labels[c.stage]=c.label;});
 return labels;
};
