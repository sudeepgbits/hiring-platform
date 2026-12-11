import type {DB} from './db';
import {randomUUID as id} from 'node:crypto';
import {assignmentConfigSchema} from '../shared/assignment';
import {columnsFor,validateJourney,type JourneyInput,type JourneyStep} from '../shared/journey';

const bad=(message:string)=>Object.assign(new Error(message),{statusCode:409});

/** Steps in order, each with the hiring team members assigned to it. */
export async function loadJourney(tx:DB,pid:string):Promise<JourneyStep[]>{
 const steps=(await tx.query('SELECT id,ordinal,kind,title,assignment_config FROM position_steps WHERE position_id=$1 ORDER BY ordinal',[pid])).rows;
 if(!steps.length)return [];
 const members=(await tx.query(`SELECT m.id,m.step_id,m.email,u.display_name,
  EXISTS(SELECT 1 FROM users x JOIN organization_memberships om ON om.user_id=x.id WHERE lower(x.email)=m.email AND x.status='ACTIVE' AND x.account_type='EMPLOYER' AND om.status='ACTIVE') AS account_ready
  FROM position_step_members m LEFT JOIN users u ON lower(u.email)=m.email WHERE m.position_id=$1 ORDER BY m.created_at`,[pid])).rows;
 return steps.map((s:any)=>({
  id:s.id,ordinal:s.ordinal,kind:s.kind,title:s.title,
  assignment:s.assignment_config?assignmentConfigSchema.parse(s.assignment_config):null,
  members:members.filter((m:any)=>m.step_id===s.id).map((m:any)=>({id:m.id,email:m.email,displayName:m.display_name,accountReady:m.account_ready}))
 }));
}

/**
 * Replaces the whole journey. Steps a candidate has already reached are frozen
 * in place (same id, kind and position) so a live pipeline never loses a stage
 * someone is standing in; new steps may be appended after them.
 */
export async function saveJourney(tx:DB,pid:string,input:JourneyInput,actorId:string|null):Promise<JourneyStep[]>{
 validateJourney(input);
 const existing=await loadJourney(tx,pid);
 if(existing.length){
  const applications=(await tx.query('SELECT pipeline_stage FROM applications WHERE position_id=$1',[pid])).rows;
  const columns=columnsFor(existing);
  const reached=applications.reduce((max:number,a:any)=>{
   const column=columns.find(c=>c.stage===a.pipeline_stage);
   return column&&column.ordinal>max?column.ordinal:max;
  },0);
  const locked=existing.filter(s=>s.ordinal<=reached);
  locked.forEach((step,index)=>{
   const next=input[index];
   if(!next||next.kind!==step.kind||(next.id!==undefined&&next.id!==step.id))
    throw bad(`Candidates have already reached "${step.title}". Keep that step in place and add new steps after it.`);
  });
  input.slice(0,locked.length).forEach((next,index)=>{if(!next.id)next.id=locked[index].id;});
 }
 input.forEach(step=>{
  if(step.id&&!existing.some(s=>s.id===step.id))throw bad('That step does not belong to this position');
 });

 await tx.query('DELETE FROM position_step_members WHERE position_id=$1',[pid]);
 await tx.query('DELETE FROM position_steps WHERE position_id=$1',[pid]);
 for(const [index,step] of input.entries()){
  const previous=step.id?existing.find(s=>s.id===step.id):undefined;
  const config=step.assignment??previous?.assignment??null;
  const stepId=step.id??id();
  await tx.query('INSERT INTO position_steps(id,position_id,ordinal,kind,title,assignment_config) VALUES($1,$2,$3,$4,$5,$6)',
   [stepId,pid,index+1,step.kind,step.title,config?JSON.stringify(config):null]);
  const emails=[...new Set(step.members&&step.members.length?step.members:step.members===undefined?previous?.members.map(m=>m.email)??[]:[])];
  for(const email of emails){
   await tx.query('INSERT INTO position_step_members(id,position_id,step_id,email,added_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(step_id,email) DO NOTHING',
    [id(),pid,stepId,email,actorId]);
  }
 }
 await mirrorAssignmentConfig(tx,pid);
 return loadJourney(tx,pid);
}

/** Positions keep the first assignment step's config in their legacy column. */
async function mirrorAssignmentConfig(tx:DB,pid:string){
 const first=(await tx.query("SELECT assignment_config FROM position_steps WHERE position_id=$1 AND kind='ASSIGNMENT' AND assignment_config IS NOT NULL ORDER BY ordinal LIMIT 1",[pid])).rows[0];
 const next=first?.assignment_config??null;
 const current=(await tx.query('SELECT assignment_config FROM positions WHERE id=$1',[pid])).rows[0];
 const changed=JSON.stringify(current?.assignment_config??null)!==JSON.stringify(next);
 await tx.query('UPDATE positions SET assignment_config=$1,assignment_config_version=assignment_config_version+$2 WHERE id=$3',
  [next?JSON.stringify(next):null,changed?1:0,pid]);
}

/** The assignment step a candidate's stage belongs to, if any. */
export async function assignmentConfigForStage(tx:DB,pid:string,stage:string){
 const journey=await loadJourney(tx,pid);
 const column=columnsFor(journey).find(c=>c.stage===stage);
 if(column?.kind!=='ASSIGNMENT')return null;
 const step=journey.find(s=>s.id===column.stepId);
 return step?.assignment??null;
}
